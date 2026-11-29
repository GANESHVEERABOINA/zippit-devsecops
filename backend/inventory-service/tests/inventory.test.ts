import crypto from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { SignJWT, importPKCS8 } from 'jose';
import type { PrismaClient, AvailabilityStatus, ReservationStatus } from '@prisma/client';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createAuthVerifier, createMetrics } from '../src/lib/infra.js';

describe('Inventory Service Concurrency, Commit & Offline Sales Suite', () => {
  const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const svcKp = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

  const store1 = '50000000-0000-4000-8000-000000000001';
  const owner1 = '20000000-0000-4000-8000-000000000001';
  const owner2 = '20000000-0000-4000-8000-000000000002';
  const listing1 = '80000000-0000-4000-8000-000000000001';

  const items: Array<{ id: string; storeId: string; ownerUserId: string; listingId: string; productId: string; onHandQty: number; reservedQty: number; lowStockThreshold: number; availabilityStatus: AvailabilityStatus; updatedAt: Date }> = [
    { id: crypto.randomUUID(), storeId: store1, ownerUserId: owner1, listingId: listing1, productId: crypto.randomUUID(), onHandQty: 5, reservedQty: 0, lowStockThreshold: 2, availabilityStatus: 'IN_STOCK', updatedAt: new Date() },
  ];
  const reservations: Array<{ id: string; orderId: string; storeId: string; status: ReservationStatus; expiresAt: Date; committedAt: Date | null; releasedAt: Date | null; reason: string | null; items: Array<{ listingId: string; quantity: number }> }> = [];
  const adjustments: Array<Record<string, unknown>> = [];

  // Serialized mutex to mirror PostgreSQL row-level locking semantics in memory test
  let lock = Promise.resolve();
  const memPrisma = {
    $queryRaw: async () => [{ ok: 1 }],
    $transaction: async <T>(fn: (tx: PrismaClient) => Promise<T>) => {
      const prev = lock;
      let release!: () => void;
      lock = new Promise<void>((r) => { release = r; });
      await prev;
      try {
        return await fn(memPrisma as unknown as PrismaClient);
      } finally {
        release();
      }
    },
    inventoryItem: {
      findMany: async ({ where }: { where: { listingId?: { in: string[] }; ownerUserId?: string } }) =>
        items.filter((i) => (!where.listingId?.in || where.listingId.in.includes(i.listingId)) && (!where.ownerUserId || i.ownerUserId === where.ownerUserId)),
      findUnique: async ({ where }: { where: { listingId?: string; id?: string } }) =>
        items.find((i) => i.listingId === where.listingId || i.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof items)[number]> }) => {
        const idx = items.findIndex((i) => i.id === where.id);
        items[idx] = { ...items[idx]!, ...data, updatedAt: new Date() };
        return items[idx]!;
      },
    },
    inventoryReservation: {
      findUnique: async ({ where }: { where: { orderId: string } }) => reservations.find((r) => r.orderId === where.orderId) ?? null,
      findMany: async ({ where }: { where: { status: ReservationStatus; expiresAt: { lt: Date } } }) =>
        reservations.filter((r) => r.status === where.status && r.expiresAt < where.expiresAt.lt),
      create: async ({ data }: { data: { id: string; orderId: string; storeId: string; status: ReservationStatus; expiresAt: Date; items: { create: Array<{ listingId: string; quantity: number }> } } }) => {
        const rec = { id: data.id, orderId: data.orderId, storeId: data.storeId, status: data.status, expiresAt: data.expiresAt, committedAt: null, releasedAt: null, reason: null, items: data.items.create };
        reservations.push(rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof reservations)[number]> }) => {
        const idx = reservations.findIndex((r) => r.id === where.id);
        reservations[idx] = { ...reservations[idx]!, ...data };
        return reservations[idx]!;
      },
    },
    inventoryAdjustment: {
      create: async ({ data }: { data: Record<string, unknown> }) => { adjustments.push(data); return data; },
    },
    outboxEvent: { create: async ({ data }: { data: Record<string, unknown> }) => data },
  };

  let app: ReturnType<typeof createApp>['app'];
  let inventoryService: ReturnType<typeof createApp>['inventoryService'];

  async function signInternal(caller = 'order-service') {
    const pk = await importPKCS8(svcKp.privateKey, 'EdDSA');
    return new SignJWT({ svc: caller }).setProtectedHeader({ alg: 'EdDSA', kid: caller }).setSubject(caller).setIssuer('zippit-internal').setAudience('inventory-service').setExpirationTime('1m').sign(pk);
  }
  async function signUser(sub: string, role: string) {
    const pk = await importPKCS8(kp.privateKey, 'RS256');
    return new SignJWT({ role, status: 'ACTIVE', mfaVerified: false, email: `${sub}@zippit.local` })
      .setProtectedHeader({ alg: 'RS256' }).setSubject(sub).setIssuer('zippit-auth').setAudience('zippit-api').setExpirationTime('10m').sign(pk);
  }

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test', port: 0, host: '127.0.0.1', serviceName: 'inventory-service', appVersion: '1.0.0', logLevel: 'silent',
      databaseUrl: 'postgresql://test:test@localhost:5432/zippit_inventory', reservationTtlSeconds: 120,
      jwtIssuer: 'zippit-auth', jwtAudience: 'zippit-api', jwtPublicKey: kp.publicKey, jwtAdditionalPublicKeys: {},
      internalServicePublicKeys: { 'order-service': svcKp.publicKey }, corsAllowedOrigins: ['http://localhost:3000'],
      trustProxyHops: 1, otelEnabled: false, otelSamplingRatio: 0,
    };
    const built = createApp({ config, prisma: memPrisma as unknown as PrismaClient, logger: pino({ level: 'silent' }), metrics: createMetrics('inv-test'), verifier: await createAuthVerifier(config), isRabbitConnected: () => false });
    app = built.app;
    inventoryService = built.inventoryService;
  });

  it('prevents overselling under concurrent checkout reservations and avoids double-commit deduction', async () => {
    const svcTok = await signInternal();
    const orderA = crypto.randomUUID();
    const orderB = crypto.randomUUID();

    const [resA, resB] = await Promise.all([
      request(app).post('/api/v1/inventory/internal/reserve').set('X-Service-Token', svcTok).send({ orderId: orderA, storeId: store1, items: [{ listingId: listing1, quantity: 4 }] }),
      request(app).post('/api/v1/inventory/internal/reserve').set('X-Service-Token', svcTok).send({ orderId: orderB, storeId: store1, items: [{ listingId: listing1, quantity: 4 }] }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winnerOrder = resA.status === 201 ? orderA : orderB;
    expect(items[0]!.reservedQty).toBe(4);
    expect(items[0]!.onHandQty - items[0]!.reservedQty).toBe(1);

    // Commit twice -> must deduct only once (5 -> 1)
    const c1 = await request(app).post('/api/v1/inventory/internal/commit').set('X-Service-Token', svcTok).send({ orderId: winnerOrder });
    const c2 = await request(app).post('/api/v1/inventory/internal/commit').set('X-Service-Token', svcTok).send({ orderId: winnerOrder });
    expect(c1.status).toBe(200);
    expect(c2.body.alreadyCommitted).toBe(true);
    expect(items[0]!.onHandQty).toBe(1);
    expect(items[0]!.reservedQty).toBe(0);
  });

  it('releases expired reservations and prevents cross-store stock adjustments', async () => {
    const svcTok = await signInternal();
    const expiredOrder = crypto.randomUUID();
    await request(app).post('/api/v1/inventory/internal/reserve').set('X-Service-Token', svcTok).send({ orderId: expiredOrder, storeId: store1, items: [{ listingId: listing1, quantity: 1 }] });
    reservations.find((r) => r.orderId === expiredOrder)!.expiresAt = new Date(Date.now() - 5000);

    const swept = await inventoryService.sweepExpiredReservations();
    expect(swept).toBe(1);
    expect(items[0]!.reservedQty).toBe(0);

    const owner2Tok = await signUser(owner2, 'STORE_OWNER');
    const tamper = await request(app)
      .post(`/api/v1/inventory/owner/items/${listing1}/adjust`)
      .set('Authorization', `Bearer ${owner2Tok}`)
      .send({ type: 'OFFLINE_SALE', quantityDelta: -1, reason: 'Tamper attempt' });
    expect(tamper.status).toBe(403);
  });
});
