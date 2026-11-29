import crypto from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { SignJWT, importPKCS8 } from 'jose';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createCacheClient, createMetrics } from '../src/lib/infra.js';
import { createAuthVerifier } from '../src/lib/infra.js';
import { buildSeedListings } from '../prisma/seed.js';

describe('Catalog Service Multi-Vendor Seed & Pricing Isolation Suite', () => {
  const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const svcKp = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const seeded = buildSeedListings();

  const categories = seeded.categories.map((c) => ({ ...c, isActive: true, createdAt: new Date(), updatedAt: new Date() }));
  const catById = new Map(categories.map((c) => [c.id, c]));
  const catIdBySlug = new Map(categories.map((c) => [c.slug, c.id]));
  const products = seeded.products.map((p) => {
    const cid = catIdBySlug.get(p.categorySlug)!;
    return {
      ...p,
      categoryId: cid,
      imageUrl: p.imageUrl ?? `/assets/skus/${p.sku}.svg`,
      description: `${p.name} (${p.unitLabel}) sourced fresh`,
      isActive: true,
      category: catById.get(cid)!,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  });
  const prodById = new Map(products.map((p) => [p.id, p]));
  const listings = seeded.listings.map((l) => ({ ...l, isStoreActive: true, isListed: true, product: prodById.get(l.productId)!, createdAt: new Date(), updatedAt: new Date() }));

  function matchesListingWhere(l: (typeof listings)[number], where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.storeId && typeof where.storeId === 'string' && l.storeId !== where.storeId) return false;
    if (where.productId && l.productId !== where.productId) return false;
    if (where.id && typeof where.id === 'object' && where.id !== null && 'not' in where.id) {
      if (l.id === (where.id as { not: string }).not) return false;
    }
    const prodWhere = where.product as { category?: { slug?: string } } | undefined;
    if (prodWhere?.category?.slug && l.product.category.slug !== prodWhere.category.slug) return false;
    if (Array.isArray(where.OR)) {
      const needle = String(
        (where.OR[0] as { storeName?: { contains?: string } })?.storeName?.contains ?? '',
      ).toLowerCase();
      if (needle) {
        const hay = `${l.storeName} ${l.product.name} ${l.product.brand ?? ''} ${l.product.description ?? ''} ${l.product.category.name}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
    }
    return true;
  }

  const memPrisma = {
    $queryRaw: async () => [{ ok: 1 }],
    $transaction: async <T>(fn: (tx: PrismaClient) => Promise<T>) => fn(memPrisma as unknown as PrismaClient),
    category: {
      findMany: async () => categories,
      findUnique: async ({ where }: { where: { id?: string; slug?: string } }) => categories.find((c) => c.id === where.id || c.slug === where.slug) ?? null,
    },
    storeListing: {
      findMany: async ({ where, skip = 0, take = 50 }: { where?: Record<string, unknown>; skip?: number; take?: number }) => {
        const filtered = listings.filter((l) => matchesListingWhere(l, where));
        return filtered.slice(skip, skip + take);
      },
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        listings.filter((l) => matchesListingWhere(l, where)).length,
      findUnique: async ({ where }: { where: { id?: string } }) => listings.find((l) => l.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof listings)[number]> }) => {
        const idx = listings.findIndex((l) => l.id === where.id);
        listings[idx] = { ...listings[idx]!, ...data };
        return listings[idx]!;
      },
    },
    outboxEvent: { create: async ({ data }: { data: Record<string, unknown> }) => data },
  };

  let app: ReturnType<typeof createApp>['app'];

  async function signUser(sub: string, role: string) {
    const pk = await importPKCS8(kp.privateKey, 'RS256');
    return new SignJWT({ role, status: 'ACTIVE', mfaVerified: false, email: `${sub}@zippit.local` })
      .setProtectedHeader({ alg: 'RS256' }).setSubject(sub).setIssuer('zippit-auth').setAudience('zippit-api').setExpirationTime('10m').sign(pk);
  }

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test', port: 0, host: '127.0.0.1', serviceName: 'catalog-service', appVersion: '1.0.0', logLevel: 'silent',
      databaseUrl: 'postgresql://test:test@localhost:5432/zippit_catalog', storeServiceUrl: 'http://localhost:5011',
      jwtIssuer: 'zippit-auth', jwtAudience: 'zippit-api', jwtPublicKey: kp.publicKey, jwtAdditionalPublicKeys: {},
      internalServicePublicKeys: { 'order-service': svcKp.publicKey }, corsAllowedOrigins: ['http://localhost:3000'],
      trustProxyHops: 1, otelEnabled: false, otelSamplingRatio: 0,
    };
    const logger = pino({ level: 'silent' });
    app = createApp({
      config, prisma: memPrisma as unknown as PrismaClient, logger, metrics: createMetrics('catalog-test'),
      verifier: await createAuthVerifier(config), cache: createCacheClient(undefined, logger), isRabbitConnected: () => false,
    }).app;
  });

  it('verifies exact seed invariants: 12 categories (incl. Fresh Fruits) and 170 unique-SKU store listings across 6 stores', () => {
    expect(seeded.categories).toHaveLength(12);
    expect(seeded.categories.some((c) => c.slug === 'fresh-fruits')).toBe(true);
    expect(seeded.products.filter((p) => p.categorySlug === 'fresh-fruits')).toHaveLength(5);
    expect(new Set(seeded.products.map((p) => p.imageUrl)).size).toBe(seeded.products.length);
    expect(seeded.listings).toHaveLength(170);
    const countsByStore = seeded.listings.reduce<Record<string, number>>((acc, l) => {
      acc[l.storeName] = (acc[l.storeName] ?? 0) + 1;
      return acc;
    }, {});
    expect(countsByStore).toEqual({
      'FreshMart Supermarket': 40,
      'Daily Basket': 40,
      'Green Harvest': 25,
      'Royal Kitchen': 30,
      'Fresh Cuts': 15,
      'Sweet Cravings': 20,
    });
  });

  it('returns 12 categories, supports multi-field search & comparison alternatives, and prevents cross-store tampering', async () => {
    const catsRes = await request(app).get('/api/v1/catalog/categories');
    expect(catsRes.status).toBe(200);
    expect(catsRes.body.categories).toHaveLength(12);

    // Search by store name returns matching store items
    const storeSearchRes = await request(app).get('/api/v1/catalog/listings?q=Sweet%20Cravings');
    expect(storeSearchRes.status).toBe(200);
    expect(storeSearchRes.body.items.length).toBeGreaterThan(0);

    // Comparison alternatives include both alternatives and product details
    const overlapping = listings.find((l) => l.product.sku === 'GRO-001' && l.storeName === 'FreshMart Supermarket')!;
    const detailRes = await request(app).get(`/api/v1/catalog/listings/${overlapping.id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.alternatives.length).toBeGreaterThan(0);
    expect(detailRes.body.alternatives[0].product.sku).toBe('GRO-001');

    const owner2Tok = await signUser('20000000-0000-4000-8000-000000000002', 'STORE_OWNER');
    const freshMartListing = listings.find((l) => l.storeName === 'FreshMart Supermarket')!;
    const tamper = await request(app)
      .patch(`/api/v1/catalog/owner/listings/${freshMartListing.id}`)
      .set('Authorization', `Bearer ${owner2Tok}`)
      .send({ pricePaise: 100 });
    expect(tamper.status).toBe(403);
  });
});
