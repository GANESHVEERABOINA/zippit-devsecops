import crypto from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { SignJWT, importPKCS8 } from 'jose';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createAuthVerifier, createCacheClient, createMetrics } from '../src/lib/infra.js';

describe('Cart Service Single-Store Enforcement Suite', () => {
  const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const svcKp = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const carts: Array<{ id: string; customerId: string; storeId: string | null; storeName: string | null; updatedAt: Date }> = [];
  const cartItems: Array<{ id: string; cartId: string; listingId: string; productId: string; productName: string; unitLabel: string; imageUrl: string; unitPricePaise: number; quantity: number }> = [];

  const memPrisma = {
    $queryRaw: async () => [{ ok: 1 }],
    $transaction: async <T>(fn: (tx: PrismaClient) => Promise<T>) => fn(memPrisma as unknown as PrismaClient),
    cart: {
      findUnique: async ({ where }: { where: { customerId: string } }) => {
        const c = carts.find((x) => x.customerId === where.customerId);
        return c ? { ...c, items: cartItems.filter((i) => i.cartId === c.id) } : null;
      },
      create: async ({ data }: { data: { id: string; customerId: string } }) => {
        const rec = { ...data, storeId: null, storeName: null, updatedAt: new Date() };
        carts.push(rec);
        return { ...rec, items: [] };
      },
      update: async ({ where, data }: { where: { id: string }; data: { storeId: string | null; storeName: string | null } }) => {
        const idx = carts.findIndex((c) => c.id === where.id);
        carts[idx] = { ...carts[idx]!, ...data, updatedAt: new Date() };
        return carts[idx]!;
      },
    },
    cartItem: {
      findUnique: async ({ where }: { where: { cartId_listingId: { cartId: string; listingId: string } } }) =>
        cartItems.find((i) => i.cartId === where.cartId_listingId.cartId && i.listingId === where.cartId_listingId.listingId) ?? null,
      create: async ({ data }: { data: (typeof cartItems)[number] }) => { cartItems.push(data); return data; },
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof cartItems)[number]> }) => {
        const idx = cartItems.findIndex((i) => i.id === where.id);
        cartItems[idx] = { ...cartItems[idx]!, ...data };
        return cartItems[idx]!;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = cartItems.findIndex((i) => i.id === where.id);
        if (idx !== -1) cartItems.splice(idx, 1);
      },
      deleteMany: async ({ where }: { where: { cartId: string } }) => {
        for (let i = cartItems.length - 1; i >= 0; i -= 1) if (cartItems[i]!.cartId === where.cartId) cartItems.splice(i, 1);
      },
      count: async ({ where }: { where: { cartId: string } }) => cartItems.filter((i) => i.cartId === where.cartId).length,
    },
  };

  const listingA = '80000000-0000-4000-8000-000000000001';
  const listingB = '80000000-0000-4000-8000-000000000041';
  const storeA = '50000000-0000-4000-8000-000000000001';
  const storeB = '50000000-0000-4000-8000-000000000002';

  let app: ReturnType<typeof createApp>['app'];

  async function signCust(sub: string) {
    const pk = await importPKCS8(kp.privateKey, 'RS256');
    return new SignJWT({ role: 'CUSTOMER', status: 'ACTIVE', mfaVerified: false, email: `${sub}@zippit.local` })
      .setProtectedHeader({ alg: 'RS256' }).setSubject(sub).setIssuer('zippit-auth').setAudience('zippit-api').setExpirationTime('10m').sign(pk);
  }

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test', port: 0, host: '127.0.0.1', serviceName: 'cart-service', appVersion: '1.0.0', logLevel: 'silent',
      databaseUrl: 'postgresql://test:test@localhost:5432/zippit_cart', catalogServiceUrl: 'http://localhost:5003',
      jwtIssuer: 'zippit-auth', jwtAudience: 'zippit-api', jwtPublicKey: kp.publicKey, jwtAdditionalPublicKeys: {},
      internalServicePublicKeys: { 'order-service': svcKp.publicKey }, corsAllowedOrigins: ['http://localhost:3000'],
      trustProxyHops: 1, otelEnabled: false, otelSamplingRatio: 0,
    };
    const logger = pino({ level: 'silent' });
    app = createApp({
      config, prisma: memPrisma as unknown as PrismaClient, logger, metrics: createMetrics('cart-test'),
      verifier: await createAuthVerifier(config), cache: createCacheClient(undefined, logger),
      fetchListing: async (id) => {
        if (id === listingA) return { listingId: listingA, storeId: storeA, storeName: 'FreshMart Supermarket', productId: crypto.randomUUID(), productName: 'Milk', unitLabel: '500ml', imageUrl: '/x.png', pricePaise: 2800, isListed: true };
        if (id === listingB) return { listingId: listingB, storeId: storeB, storeName: 'Daily Basket', productId: crypto.randomUUID(), productName: 'Soda', unitLabel: '300ml', imageUrl: '/y.png', pricePaise: 4000, isListed: true };
        return null;
      },
    }).app;
  });

  it('requires explicit confirmation before switching stores in cart', async () => {
    const tok = await signCust('40000000-0000-4000-8000-000000000001');
    const r1 = await request(app).post('/api/v1/cart/items').set('Authorization', `Bearer ${tok}`).send({ listingId: listingA, quantity: 2 });
    expect(r1.status).toBe(200);
    expect(r1.body.cart.subtotalPaise).toBe(5600);

    const conflict = await request(app).post('/api/v1/cart/items').set('Authorization', `Bearer ${tok}`).send({ listingId: listingB, quantity: 1 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('STORE_CONFLICT');

    const switched = await request(app).post('/api/v1/cart/items').set('Authorization', `Bearer ${tok}`).send({ listingId: listingB, quantity: 1, replaceStore: true });
    expect(switched.status).toBe(200);
    expect(switched.body.cart.storeId).toBe(storeB);
    expect(switched.body.cart.items).toHaveLength(1);
  });
});
