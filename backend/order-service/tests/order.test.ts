import crypto from 'node:crypto';
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { SignJWT } from 'jose';
import type { OrderStatus, PrismaClient } from '@prisma/client';
import { loadConfig } from '../src/config/env.js';
import { createAuthManager, createLogger, createMetrics } from '../src/lib/infra.js';
import { createApp } from '../src/app.js';
import type { OrderClients } from '../src/services/clients.js';

const userKeys = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const internalKeys = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const STORE_A = '50000000-0000-4000-8000-000000000001';
const OWNER_A = '20000000-0000-4000-8000-000000000001';
const STORE_B = '50000000-0000-4000-8000-000000000002';
const OWNER_B = '20000000-0000-4000-8000-000000000002';
const CUST_1 = '40000000-0000-4000-8000-000000000001';
const CUST_2 = '40000000-0000-4000-8000-000000000002';
const PROD_MILK = '70000000-0000-4000-8000-000000000009';
const LISTING_A = '80000000-0000-4000-8000-000000000009';
const LISTING_B = '80000000-0000-4000-8000-000000000049';

interface StoredOrder {
  id: string;
  orderNumber: string;
  customerId: string;
  storeId: string;
  storeOwnerUserId: string;
  storeName: string;
  deliveryAddressId: string | null;
  deliveryLabel: string;
  deliveryArea: string;
  deliveryAddressLine: string;
  deliveryLat: number;
  deliveryLng: number;
  pickupLat: number;
  pickupLng: number;
  status: OrderStatus;
  subtotalPaise: number;
  deliveryChargePaise: number;
  platformFeePaise: number;
  totalPaise: number;
  paymentMethod: string | null;
  reservationId: string | null;
  assignedPartnerId: string | null;
  confirmationExpiresAt: Date;
  rejectionReason: string | null;
  alternativeOptions: unknown;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
  items: Array<Record<string, unknown>>;
  history: Array<Record<string, unknown>>;
}

function createFakeOrderPrisma() {
  const orders = new Map<string, StoredOrder>();
  const outbox: Array<Record<string, unknown>> = [];
  const processed = new Set<string>();

  const api = {
    $queryRaw: async () => [{ '?column?': 1 }],
    $transaction: async <T>(fn: (tx: typeof api) => Promise<T>) => fn(api),
    order: {
      findUnique: async ({ where }: { where: { id?: string; idempotencyKey?: string } }) => {
        if (where.id) return orders.get(where.id) ?? null;
        if (where.idempotencyKey) return [...orders.values()].find((o) => o.idempotencyKey === where.idempotencyKey) ?? null;
        return null;
      },
      findMany: async ({ where }: { where?: Partial<{ customerId: string; storeOwnerUserId: string; status: OrderStatus }> }) => {
        return [...orders.values()].filter((o) => {
          if (where?.customerId && o.customerId !== where.customerId) return false;
          if (where?.storeOwnerUserId && o.storeOwnerUserId !== where.storeOwnerUserId) return false;
          if (where?.status && o.status !== where.status) return false;
          return true;
        });
      },
      create: async ({ data }: { data: Record<string, unknown> & { items?: { create: Array<Record<string, unknown>> }; history?: { create: Record<string, unknown> } } }) => {
        const rec: StoredOrder = {
          ...(data as unknown as StoredOrder),
          createdAt: new Date(),
          updatedAt: new Date(),
          assignedPartnerId: null,
          paymentMethod: null,
          rejectionReason: null,
          alternativeOptions: null,
          items: data.items?.create ?? [],
          history: data.history?.create ? [data.history.create] : [],
        };
        orders.set(rec.id, rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<StoredOrder> }) => {
        const existing = orders.get(where.id);
        if (!existing) throw new Error('Missing order');
        Object.assign(existing, data, { updatedAt: new Date() });
        return existing;
      },
    },
    orderStateHistory: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const ord = orders.get(String(data.orderId));
        if (ord) ord.history.push(data);
        return data;
      },
    },
    outboxEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        outbox.push(data);
        return data;
      },
    },
    processedEvent: {
      findUnique: async ({ where }: { where: { eventId: string } }) => (processed.has(where.eventId) ? { eventId: where.eventId } : null),
      create: async ({ data }: { data: { eventId: string } }) => {
        processed.add(data.eventId);
        return data;
      },
    },
  };
  return { prisma: api as unknown as PrismaClient, orders, outbox };
}

function createMockClients() {
  const calls = { reserved: [] as string[], committed: [] as string[], released: [] as string[], cleared: [] as string[], refunded: [] as string[] };
  const clients: OrderClients = {
    async checkStoreServiceability(storeId) {
      if (storeId === STORE_A) {
        return { serviceable: true, reason: 'OK', straightLineDistanceKm: 0.4, store: { id: STORE_A, name: 'FreshMart Supermarket', ownerUserId: OWNER_A, latitude: 17.4368, longitude: 78.4479, avgPrepMinutes: 12, fulfillmentScore: 0.96 } };
      }
      return { serviceable: true, reason: 'OK', straightLineDistanceKm: 1.1, store: { id: STORE_B, name: 'Daily Basket', ownerUserId: OWNER_B, latitude: 17.4439, longitude: 78.4448, avgPrepMinutes: 15, fulfillmentScore: 0.91 } };
    },
    async findNearbyStores() {
      return [
        { id: STORE_A, name: 'FreshMart Supermarket', ownerUserId: OWNER_A, latitude: 17.4368, longitude: 78.4479, avgPrepMinutes: 12, fulfillmentScore: 0.96, straightLineDistanceKm: 0.4 },
        { id: STORE_B, name: 'Daily Basket', ownerUserId: OWNER_B, latitude: 17.4439, longitude: 78.4448, avgPrepMinutes: 15, fulfillmentScore: 0.91, straightLineDistanceKm: 1.1 },
      ];
    },
    async quoteCatalog(storeId, items) {
      const unit = storeId === STORE_A ? 3400 : 3600;
      return {
        allFound: true,
        subtotalPaise: items.reduce((s, i) => s + i.quantity * unit, 0),
        quotedItems: items.map((i) => ({ listingId: i.listingId, productId: PROD_MILK, productName: 'Heritage Full Cream Milk 500ml', unitLabel: '500 ml', unitPricePaise: unit, lineTotalPaise: unit * i.quantity, quantity: i.quantity, found: true as const })),
      };
    },
    async findAlternativeStores(_productIds, quantities, excludeStoreId) {
      const qty = quantities[PROD_MILK] ?? 1;
      const all = [
        { storeId: STORE_A, storeName: 'FreshMart Supermarket', subtotalPaise: 3400 * qty, items: [{ listingId: LISTING_A, productId: PROD_MILK, name: 'Heritage Full Cream Milk 500ml', pricePaise: 3400, quantity: qty }] },
        { storeId: STORE_B, storeName: 'Daily Basket', subtotalPaise: 3600 * qty, items: [{ listingId: LISTING_B, productId: PROD_MILK, name: 'Heritage Full Cream Milk 500ml', pricePaise: 3600, quantity: qty }] },
      ];
      return all.filter((x) => x.storeId !== excludeStoreId);
    },
    async checkInventoryBatch(listingIds) {
      return listingIds.map((listingId) => ({ listingId, storeId: listingId === LISTING_A ? STORE_A : STORE_B, availableQty: 25 }));
    },
    async reserveInventory(orderId) {
      calls.reserved.push(orderId);
      return { reservationId: crypto.randomUUID() };
    },
    async commitInventory(orderId) {
      calls.committed.push(orderId);
    },
    async releaseInventory(orderId) {
      calls.released.push(orderId);
    },
    async quoteFees(subtotalPaise) {
      return { deliveryChargePaise: 3000, platformFeePaise: 500, customerTotalPaise: subtotalPaise + 3500 };
    },
    async simulatePayment(payload) {
      if (payload.simulateOutcome === 'FAIL') return { status: 'FAILED', failureReason: 'Simulated decline' };
      return { status: 'SUCCEEDED', failureReason: null };
    },
    async refundPayment(orderId) {
      calls.refunded.push(orderId);
    },
    async clearCart(customerId) {
      calls.cleared.push(customerId);
    },
  };
  return { clients, calls };
}

async function signUserToken(sub: string, role: 'CUSTOMER' | 'STORE_OWNER' | 'ADMIN') {
  return new SignJWT({ role, status: 'ACTIVE', mfaVerified: role === 'ADMIN', email: `${role.toLowerCase()}@zippit.local` })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer('zippit-auth')
    .setAudience('zippit-api')
    .setExpirationTime('10m')
    .sign(await importPrivate());
}

let cachedPriv: CryptoKey | Awaited<ReturnType<typeof importPKCS8Shim>> | undefined;
async function importPKCS8Shim() {
  const { importPKCS8 } = await import('jose');
  return importPKCS8(userKeys.privateKey, 'EdDSA');
}
async function importPrivate() {
  cachedPriv ??= await importPKCS8Shim();
  return cachedPriv as Awaited<ReturnType<typeof importPKCS8Shim>>;
}

describe('Order Service state machine, saga & tenant isolation', () => {
  let app: ReturnType<typeof createApp>['app'];
  let orderService: ReturnType<typeof createApp>['orderService'];
  let calls: ReturnType<typeof createMockClients>['calls'];
  let cust1Token: string;
  let cust2Token: string;
  let ownerAToken: string;
  let ownerBToken: string;

  beforeEach(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/zippit_orders',
      JWT_PUBLIC_KEY: userKeys.publicKey,
      INTERNAL_SERVICE_PRIVATE_KEY: internalKeys.privateKey,
      INTERNAL_SERVICE_PUBLIC_KEYS_JSON: JSON.stringify({ 'order-service': internalKeys.publicKey }),
      LOG_LEVEL: 'silent',
    });
    const auth = await createAuthManager(config);
    const fakeDb = createFakeOrderPrisma();
    const mock = createMockClients();
    calls = mock.calls;
    const built = createApp({
      config,
      prisma: fakeDb.prisma,
      logger: createLogger('order-service', '1.0.0', 'silent'),
      metrics: createMetrics('order-service'),
      auth,
      isRabbitConnected: () => false,
      clientsOverride: mock.clients,
    });
    app = built.app;
    orderService = built.orderService;
    cust1Token = await signUserToken(CUST_1, 'CUSTOMER');
    cust2Token = await signUserToken(CUST_2, 'CUSTOMER');
    ownerAToken = await signUserToken(OWNER_A, 'STORE_OWNER');
    ownerBToken = await signUserToken(OWNER_B, 'STORE_OWNER');
  });

  it('ranks eligible stores, enforces idempotency, confirms stock, commits inventory on prep, and dispatches delivery', async () => {
    const rankRes = await request(app)
      .post('/api/v1/orders/eligible-stores')
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ lat: 17.4375, lng: 78.4483, productQuantities: { [PROD_MILK]: 2 } });
    expect(rankRes.status).toBe(200);
    expect(rankRes.body.stores[0].storeId).toBe(STORE_A);

    const createPayload = {
      storeId: STORE_A,
      deliveryLabel: 'Home',
      deliveryArea: 'Ameerpet',
      deliveryAddressLine: 'Flat 302, Maitrivanam Road, Ameerpet',
      deliveryLat: 17.4375,
      deliveryLng: 78.4483,
      items: [{ listingId: LISTING_A, quantity: 2 }],
    };

    const res1 = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-checkout-0001')
      .send(createPayload);
    expect(res1.status).toBe(201);
    expect(res1.body.order.status).toBe('PENDING_STORE_CONFIRMATION');
    expect(res1.body.order.totalPaise).toBe(6800 + 3500);
    expect(calls.reserved).toHaveLength(1);

    const replay = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-checkout-0001')
      .send(createPayload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(calls.reserved).toHaveLength(1);

    const orderId = res1.body.order.id as string;

    // Cross-tenant store owner blocked
    const wrongOwner = await request(app)
      .post(`/api/v1/orders/store/${orderId}/confirm`)
      .set('Authorization', `Bearer ${ownerBToken}`);
    expect(wrongOwner.status).toBe(403);

    // Invalid state transition before confirm (cannot prepare directly)
    const badPrep = await request(app)
      .post(`/api/v1/orders/store/${orderId}/fulfillment`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ status: 'PREPARING' });
    expect(badPrep.status).toBe(409);

    // Store confirms -> PAYMENT_PENDING
    const confRes = await request(app)
      .post(`/api/v1/orders/store/${orderId}/confirm`)
      .set('Authorization', `Bearer ${ownerAToken}`);
    expect(confRes.status).toBe(200);
    expect(confRes.body.order.status).toBe('PAYMENT_PENDING');

    // Customer pays -> CONFIRMED
    const payRes = await request(app)
      .post(`/api/v1/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-pay-0001')
      .send({ method: 'UPI_SIM', simulateOutcome: 'SUCCESS' });
    expect(payRes.status).toBe(200);
    expect(payRes.body.order.status).toBe('CONFIRMED');

    // Store prepares -> COMMITS inventory
    const prepRes = await request(app)
      .post(`/api/v1/orders/store/${orderId}/fulfillment`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ status: 'PREPARING' });
    expect(prepRes.status).toBe(200);
    expect(prepRes.body.order.status).toBe('PREPARING');
    expect(calls.committed).toEqual([orderId]);

    // Ready for pickup -> AWAITING_DELIVERY_PARTNER
    const readyRes = await request(app)
      .post(`/api/v1/orders/store/${orderId}/fulfillment`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ status: 'READY_FOR_PICKUP' });
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.order.status).toBe('AWAITING_DELIVERY_PARTNER');

    // Domain event progresses to DELIVERED idempotently
    const evtId = crypto.randomUUID();
    await orderService.handleDomainEvent({
      eventId: evtId,
      eventType: 'delivery.accepted',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: 'c1',
      producer: 'delivery-service',
      payload: { orderId, partnerId: '31000000-0000-4000-8000-000000000001' },
    });
    await orderService.handleDomainEvent({
      eventId: crypto.randomUUID(),
      eventType: 'delivery.picked_up',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: 'c1',
      producer: 'delivery-service',
      payload: { orderId },
    });
    await orderService.handleDomainEvent({
      eventId: crypto.randomUUID(),
      eventType: 'delivery.status_updated',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: 'c1',
      producer: 'delivery-service',
      payload: { orderId, status: 'OUT_FOR_DELIVERY' },
    });
    await orderService.handleDomainEvent({
      eventId: crypto.randomUUID(),
      eventType: 'delivery.completed',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: 'c1',
      producer: 'delivery-service',
      payload: { orderId },
    });

    // Cross-customer order read forbidden
    const otherCust = await request(app)
      .get(`/api/v1/orders/${orderId}`)
      .set('Authorization', `Bearer ${cust2Token}`);
    expect(otherCust.status).toBe(403);

    const finalGet = await request(app)
      .get(`/api/v1/orders/${orderId}`)
      .set('Authorization', `Bearer ${cust1Token}`);
    expect(finalGet.status).toBe(200);
    expect(finalGet.body.order.status).toBe('DELIVERED');
  });

  it('releases inventory reservation on simulated payment failure and handles store rejection with customer-confirmed fallback', async () => {
    // 1. Payment failure compensation
    const res1 = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-fail-order-1')
      .send({
        storeId: STORE_A,
        deliveryLabel: 'Home',
        deliveryArea: 'Ameerpet',
        deliveryAddressLine: 'Flat 302, Maitrivanam Road, Ameerpet',
        deliveryLat: 17.4375,
        deliveryLng: 78.4483,
        items: [{ listingId: LISTING_A, quantity: 1 }],
      });
    const orderFailId = res1.body.order.id as string;

    await request(app).post(`/api/v1/orders/store/${orderFailId}/confirm`).set('Authorization', `Bearer ${ownerAToken}`);
    const payFail = await request(app)
      .post(`/api/v1/orders/${orderFailId}/pay`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-pay-fail-1')
      .send({ method: 'CARD_SIM', simulateOutcome: 'FAIL' });
    expect(payFail.status).toBe(200);
    expect(payFail.body.order.status).toBe('PAYMENT_FAILED');
    expect(calls.released).toContain(orderFailId);

    // 2. Store rejection -> suggests Daily Basket alternative -> requires customer explicit price confirmation
    const res2 = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-reject-order-2')
      .send({
        storeId: STORE_A,
        deliveryLabel: 'Home',
        deliveryArea: 'Ameerpet',
        deliveryAddressLine: 'Flat 302, Maitrivanam Road, Ameerpet',
        deliveryLat: 17.4375,
        deliveryLng: 78.4483,
        items: [{ listingId: LISTING_A, quantity: 1 }],
      });
    const rejectedOrderId = res2.body.order.id as string;

    const rejRes = await request(app)
      .post(`/api/v1/orders/store/${rejectedOrderId}/reject`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ reason: 'Physical shelf item damaged' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.order.status).toBe('CANCELLED');
    expect(calls.released).toContain(rejectedOrderId);
    expect(rejRes.body.alternatives).toHaveLength(1);
    const alt = rejRes.body.alternatives[0] as { storeId: string; totalPaise: number };
    expect(alt.storeId).toBe(STORE_B);

    // Mismatched expected total fails safely
    const mismatchAlt = await request(app)
      .post(`/api/v1/orders/${rejectedOrderId}/confirm-alternative`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-alt-mismatch')
      .send({ storeId: STORE_B, expectedTotalPaise: 999999 });
    expect(mismatchAlt.status).toBe(409);

    // Confirmed alternative creates new order at Store B without silent auto-charge
    const confirmedAlt = await request(app)
      .post(`/api/v1/orders/${rejectedOrderId}/confirm-alternative`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', 'idem-alt-confirm')
      .send({ storeId: STORE_B, expectedTotalPaise: alt.totalPaise });
    expect(confirmedAlt.status).toBe(201);
    expect(confirmedAlt.body.order.storeId).toBe(STORE_B);
    expect(confirmedAlt.body.order.status).toBe('PENDING_STORE_CONFIRMATION');
  });
});
