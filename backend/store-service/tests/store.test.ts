import crypto from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { SignJWT, importPKCS8 } from 'jose';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createCacheClient, createMetrics } from '../src/lib/infra.js';
import { createAuthVerifier } from '../src/lib/auth.js';
import { haversineMeters } from '../src/services/store.service.js';
import { SEED_STORES } from '../prisma/seed.js';

describe('Store Service Spatial Serviceability & Tenant Isolation Suite', () => {
  const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const svcKp = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const stores = SEED_STORES.map((s) => ({ ...s, approvalStatus: 'APPROVED', approvedBy: '10000000-0000-4000-8000-000000000001', approvedAt: new Date(), suspensionReason: null, city: 'Hyderabad', createdAt: new Date(), updatedAt: new Date() }));
  const outbox: Array<Record<string, unknown>> = [];

  const memPrisma = {
    $queryRaw: async () => [{ ok: 1 }],
    $transaction: async <T>(fn: (tx: PrismaClient) => Promise<T>) => fn(memPrisma as unknown as PrismaClient),
    store: {
      findUnique: async ({ where }: { where: { id: string } }) => stores.find((s) => s.id === where.id) ?? null,
      findMany: async ({ where }: { where?: { ownerUserId?: string; approvalStatus?: string } }) =>
        stores.filter((s) => (!where?.ownerUserId || s.ownerUserId === where.ownerUserId) && (!where?.approvalStatus || s.approvalStatus === where.approvalStatus)),
      create: async ({ data }: { data: (typeof stores)[number] }) => { stores.push(data); return data; },
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof stores)[number]> }) => {
        const idx = stores.findIndex((s) => s.id === where.id);
        stores[idx] = { ...stores[idx]!, ...data, updatedAt: new Date() };
        return stores[idx]!;
      },
    },
    outboxEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => { outbox.push(data); return data; },
    },
  };

  let app: ReturnType<typeof createApp>['app'];

  async function signUser(sub: string, role: string, mfaVerified = false) {
    const pk = await importPKCS8(kp.privateKey, 'RS256');
    return new SignJWT({ role, status: 'ACTIVE', mfaVerified, email: `${sub}@zippit.local` })
      .setProtectedHeader({ alg: 'RS256' }).setSubject(sub).setIssuer('zippit-auth').setAudience('zippit-api').setExpirationTime('10m').sign(pk);
  }

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test', port: 0, host: '127.0.0.1', serviceName: 'store-service', appVersion: '1.0.0', logLevel: 'silent',
      databaseUrl: 'postgresql://test:test@localhost:5432/zippit_stores', jwtIssuer: 'zippit-auth', jwtAudience: 'zippit-api',
      jwtPublicKey: kp.publicKey, jwtAdditionalPublicKeys: {}, internalServicePublicKeys: { 'order-service': svcKp.publicKey },
      defaultStoreRadiusMeters: 3000, corsAllowedOrigins: ['http://localhost:3000'], trustProxyHops: 1, otelEnabled: false, otelSamplingRatio: 0,
    };
    const verifier = await createAuthVerifier(config);
    const logger = pino({ level: 'silent' });
    app = createApp({
      config, prisma: memPrisma as unknown as PrismaClient, logger, metrics: createMetrics('store-service-test'),
      verifier, cache: createCacheClient(undefined, logger), isRabbitConnected: () => false,
      customNearbyFinder: async (lat, lng, includeClosed) =>
        stores
          .filter((s) => s.approvalStatus === 'APPROVED' && (includeClosed || s.isOpen))
          .map((s) => ({ ...s, dist: haversineMeters(lat, lng, s.latitude, s.longitude) }))
          .filter((s) => s.dist <= s.serviceRadiusMeters)
          .sort((a, b) => a.dist - b.dist)
          .map((s) => ({
            id: s.id, name: s.name, slug: s.slug, description: s.description, storeType: s.storeType,
            area: s.area, city: s.city, pincode: s.pincode, latitude: s.latitude, longitude: s.longitude,
            serviceRadiusMeters: s.serviceRadiusMeters, isOpen: s.isOpen, openingTime: s.openingTime, closingTime: s.closingTime,
            avgPrepMinutes: s.avgPrepMinutes, fulfillmentScore: s.fulfillmentScore,
            straightLineDistanceKm: Math.round((s.dist / 1000) * 100) / 100,
            distanceDisclaimer: 'Straight-line distance; road route distance may vary',
          })),
    }).app;
  });

  it('returns only open approved stores within radius for Ameerpet coordinates', async () => {
    const res = await request(app).get('/api/v1/stores/nearby?lat=17.4375&lng=78.4482');
    expect(res.status).toBe(200);
    const names = res.body.stores.map((s: { name: string }) => s.name);
    expect(names).toContain('FreshMart Supermarket');
    expect(names).toContain('Daily Basket');
    expect(names).not.toContain('Fresh Cuts'); // Fresh Cuts is seeded closed
  });

  it('blocks Store Owner 2 from modifying Store 1 (tenant isolation) and requires Admin approval on new stores', async () => {
    const owner2Tok = await signUser('20000000-0000-4000-8000-000000000002', 'STORE_OWNER');
    const tamper = await request(app)
      .patch('/api/v1/stores/50000000-0000-4000-8000-000000000001')
      .set('Authorization', `Bearer ${owner2Tok}`)
      .send({ isOpen: false });
    expect(tamper.status).toBe(403);

    const reg = await request(app)
      .post('/api/v1/stores')
      .set('Authorization', `Bearer ${owner2Tok}`)
      .send({
        name: 'Jubilee Organics',
        description: 'Organic produce and staples in Jubilee Hills',
        storeType: 'Grocery',
        addressLine: 'Road No 36, Jubilee Hills',
        area: 'Jubilee Hills',
        pincode: '500033',
        latitude: 17.4319,
        longitude: 78.4094,
      });
    expect(reg.status).toBe(201);
    expect(reg.body.store.approvalStatus).toBe('PENDING_APPROVAL');

    const adminTok = await signUser('10000000-0000-4000-8000-000000000001', 'ADMIN', true);
    const approve = await request(app)
      .post(`/api/v1/stores/admin/${reg.body.store.id}/decision`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ decision: 'APPROVED' });
    expect(approve.status).toBe(200);
    expect(approve.body.store.approvalStatus).toBe('APPROVED');
  });
});
