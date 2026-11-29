import crypto from 'node:crypto';
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { SignJWT, importPKCS8 } from 'jose';
import type { AssignmentStatus, PartnerApprovalStatus, PartnerAvailabilityStatus, PrismaClient } from '@prisma/client';
import { loadConfig } from '../src/config/env.js';
import { createAuthVerifier, createLogger, createMetrics } from '../src/lib/infra.js';
import { createApp } from '../src/app.js';

const userKeys = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const internalKeys = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const ADMIN_ID = '10000000-0000-4000-8000-000000000001';
const PARTNER_NEAR_USER = '30000000-0000-4000-8000-000000000001';
const PARTNER_FAR_USER = '30000000-0000-4000-8000-000000000002';
const PARTNER_PENDING_USER = '30000000-0000-4000-8000-000000000010';
const PARTNER_NEAR_ID = '31000000-0000-4000-8000-000000000001';
const PARTNER_FAR_ID = '31000000-0000-4000-8000-000000000002';
const PARTNER_PENDING_ID = '31000000-0000-4000-8000-000000000010';
const CUSTOMER_ID = '40000000-0000-4000-8000-000000000001';
const STORE_ID = '50000000-0000-4000-8000-000000000001';

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function createFakeDeliveryPrisma() {
  const partners = new Map<string, {
    id: string; userId: string; fullName: string; phone: string; vehicleType: string; vehicleNumber: string;
    approvalStatus: PartnerApprovalStatus; availabilityStatus: PartnerAvailabilityStatus;
    currentArea: string; currentLat: number; currentLng: number;
    activeAssignmentCount: number; ratingAvg: number; completedDeliveries: number; lastHeartbeatAt: Date;
    createdAt: Date; updatedAt: Date;
  }>([
    [
      PARTNER_NEAR_ID,
      {
        id: PARTNER_NEAR_ID, userId: PARTNER_NEAR_USER, fullName: 'Kiran Kumar', phone: '+919849001001',
        vehicleType: 'TWO_WHEELER', vehicleNumber: 'TS09EF1101', approvalStatus: 'APPROVED', availabilityStatus: 'ONLINE_AVAILABLE',
        currentArea: 'Ameerpet', currentLat: 17.4371, currentLng: 78.4481,
        activeAssignmentCount: 0, ratingAvg: 4.9, completedDeliveries: 50, lastHeartbeatAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
      },
    ],
    [
      PARTNER_FAR_ID,
      {
        id: PARTNER_FAR_ID, userId: PARTNER_FAR_USER, fullName: 'Vikram Reddy', phone: '+919849001002',
        vehicleType: 'EV_SCOOTER', vehicleNumber: 'TS09EV2202', approvalStatus: 'APPROVED', availabilityStatus: 'ONLINE_AVAILABLE',
        currentArea: 'Begumpet (3km away)', currentLat: 17.4560, currentLng: 78.4700,
        activeAssignmentCount: 0, ratingAvg: 4.8, completedDeliveries: 20, lastHeartbeatAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
      },
    ],
    [
      PARTNER_PENDING_ID,
      {
        id: PARTNER_PENDING_ID, userId: PARTNER_PENDING_USER, fullName: 'Deepak Sharma', phone: '+919849001010',
        vehicleType: 'TWO_WHEELER', vehicleNumber: 'TS09EF1010', approvalStatus: 'PENDING_APPROVAL', availabilityStatus: 'OFFLINE',
        currentArea: 'Ameerpet', currentLat: 17.4369, currentLng: 78.4480,
        activeAssignmentCount: 0, ratingAvg: 5.0, completedDeliveries: 0, lastHeartbeatAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
      },
    ],
  ]);

  const assignments = new Map<string, Record<string, unknown>>();
  const attempts = new Map<string, { id: string; orderId: string; partnerId: string; status: string }>();
  const pings: Array<Record<string, unknown>> = [];
  const outbox: Array<Record<string, unknown>> = [];
  const processed = new Set<string>();

  const api = {
    $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      if (values.length === 0) return [{ '?column?': 1 }];
      const pickupLng = Number(values[0]);
      const pickupLat = Number(values[1]);
      const excluded = (values[2] as string[]) ?? [];
      const radiusMeters = Number(values[values.length - 1]);
      return [...partners.values()]
        .filter((p) => p.approvalStatus === 'APPROVED' && p.availabilityStatus === 'ONLINE_AVAILABLE' && p.activeAssignmentCount < 2 && !excluded.includes(p.id))
        .map((p) => ({
          id: p.id, userId: p.userId, fullName: p.fullName,
          currentLat: p.currentLat, currentLng: p.currentLng,
          activeAssignmentCount: p.activeAssignmentCount, ratingAvg: p.ratingAvg,
          distanceMeters: haversineMeters(pickupLat, pickupLng, p.currentLat, p.currentLng),
        }))
        .filter((p) => p.distanceMeters <= radiusMeters)
        .sort((a, b) => a.activeAssignmentCount - b.activeAssignmentCount || a.distanceMeters - b.distanceMeters)
        .slice(0, 1)
        .map((p) => ({ ...p, distanceKm: p.distanceMeters / 1000 }));
    },
    $executeRaw: async () => 1,
    $transaction: async <T>(fn: (tx: typeof api) => Promise<T>) => fn(api),
    deliveryPartner: {
      findUnique: async ({ where }: { where: { id?: string; userId?: string } }) => {
        if (where.id) return partners.get(where.id) ?? null;
        if (where.userId) return [...partners.values()].find((p) => p.userId === where.userId) ?? null;
        return null;
      },
      findMany: async () => [...partners.values()],
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const p = partners.get(where.id)!;
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === 'object' && 'increment' in v) {
            (p as Record<string, unknown>)[k] = Number((p as Record<string, unknown>)[k]) + Number((v as { increment: number }).increment);
          } else if (v && typeof v === 'object' && 'decrement' in v) {
            (p as Record<string, unknown>)[k] = Number((p as Record<string, unknown>)[k]) - Number((v as { decrement: number }).decrement);
          } else {
            (p as Record<string, unknown>)[k] = v;
          }
        }
        return p;
      },
    },
    deliveryAssignment: {
      findUnique: async ({ where, include }: { where: { id?: string; orderId?: string }; include?: { partner?: boolean } }) => {
        const found = where.id
          ? assignments.get(where.id) ?? null
          : [...assignments.values()].find((a) => a.orderId === where.orderId) ?? null;
        if (!found) return null;
        if (include?.partner && found.partnerId) return { ...found, partner: partners.get(String(found.partnerId)) ?? null };
        return found;
      },
      findMany: async ({ where }: { where?: { partnerId?: string; status?: AssignmentStatus; offerExpiresAt?: { lt: Date } } }) => {
        return [...assignments.values()].filter((a) => {
          if (where?.partnerId && a.partnerId !== where.partnerId) return false;
          if (where?.status && a.status !== where.status) return false;
          if (where?.offerExpiresAt?.lt && (!a.offerExpiresAt || (a.offerExpiresAt as Date) >= where.offerExpiresAt.lt)) return false;
          return true;
        });
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { ...data, createdAt: new Date(), updatedAt: new Date(), acceptedAt: null, pickedUpAt: null, deliveredAt: null, cancellationReason: null };
        assignments.set(String(rec.id), rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = assignments.get(where.id)!;
        Object.assign(existing, data, { updatedAt: new Date() });
        return existing;
      },
    },
    deliveryOfferAttempt: {
      findMany: async ({ where }: { where: { orderId: string } }) => [...attempts.values()].filter((a) => a.orderId === where.orderId),
      create: async ({ data }: { data: { id: string; orderId: string; partnerId: string; status: string } }) => {
        attempts.set(`${data.orderId}:${data.partnerId}`, data);
        return data;
      },
      update: async ({ where, data }: { where: { orderId_partnerId: { orderId: string; partnerId: string } }; data: { status: string } }) => {
        const key = `${where.orderId_partnerId.orderId}:${where.orderId_partnerId.partnerId}`;
        const existing = attempts.get(key);
        if (existing) existing.status = data.status;
        return existing;
      },
    },
    deliveryTrackingPing: {
      create: async ({ data }: { data: Record<string, unknown> }) => { pings.push(data); return data; },
      findFirst: async ({ where }: { where: { assignmentId: string } }) => [...pings].reverse().find((p) => p.assignmentId === where.assignmentId) ?? null,
    },
    outboxEvent: { create: async ({ data }: { data: Record<string, unknown> }) => { outbox.push(data); return data; } },
    processedEvent: {
      findUnique: async ({ where }: { where: { eventId: string } }) => (processed.has(where.eventId) ? { eventId: where.eventId } : null),
      create: async ({ data }: { data: { eventId: string } }) => { processed.add(data.eventId); return data; },
    },
  };
  return { prisma: api as unknown as PrismaClient, outbox };
}

async function signUserToken(sub: string, role: 'CUSTOMER' | 'DELIVERY_PARTNER' | 'ADMIN') {
  const key = await importPKCS8(userKeys.privateKey, 'EdDSA');
  return new SignJWT({ role, status: 'ACTIVE', mfaVerified: role === 'ADMIN', email: `${role.toLowerCase()}@zippit.local` })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer('zippit-auth')
    .setAudience('zippit-api')
    .setExpirationTime('10m')
    .sign(key);
}

describe('Delivery Service PostGIS dispatch, PII redaction, and timeouts', () => {
  let app: ReturnType<typeof createApp>['app'];
  let deliveryService: ReturnType<typeof createApp>['deliveryService'];
  let nearToken: string;
  let farToken: string;
  let pendingToken: string;
  let custToken: string;
  let adminToken: string;

  beforeEach(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/zippit_delivery',
      OFFER_TIMEOUT_SECONDS: '30',
      JWT_PUBLIC_KEY: userKeys.publicKey,
      INTERNAL_SERVICE_PUBLIC_KEYS_JSON: JSON.stringify({ 'order-service': internalKeys.publicKey }),
      LOG_LEVEL: 'silent',
    });
    const verifier = await createAuthVerifier(config);
    const fakeDb = createFakeDeliveryPrisma();
    const built = createApp({
      config,
      prisma: fakeDb.prisma,
      logger: createLogger('delivery-service', '1.0.0', 'silent'),
      metrics: createMetrics('delivery-service'),
      verifier,
      isRabbitConnected: () => false,
    });
    app = built.app;
    deliveryService = built.deliveryService;
    nearToken = await signUserToken(PARTNER_NEAR_USER, 'DELIVERY_PARTNER');
    farToken = await signUserToken(PARTNER_FAR_USER, 'DELIVERY_PARTNER');
    pendingToken = await signUserToken(PARTNER_PENDING_USER, 'DELIVERY_PARTNER');
    custToken = await signUserToken(CUSTOMER_ID, 'CUSTOMER');
    adminToken = await signUserToken(ADMIN_ID, 'ADMIN');
  });

  it('blocks unapproved partners from going online until admin approves, redacts customer PII until offer accepted, and expands radius on decline', async () => {
    // 1. Unapproved partner cannot go ONLINE_AVAILABLE
    const blocked = await request(app)
      .put('/api/v1/delivery/partner/availability')
      .set('Authorization', `Bearer ${pendingToken}`)
      .send({ status: 'ONLINE_AVAILABLE' });
    expect(blocked.status).toBe(403);

    // 2. Dispatch order ready in Ameerpet -> selects nearest partner within 2km (Kiran Kumar)
    const orderId = crypto.randomUUID();
    await deliveryService.handleDomainEvent({
      eventId: crypto.randomUUID(),
      eventType: 'order.ready_for_pickup',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: 'corr-1',
      producer: 'order-service',
      payload: {
        orderId,
        orderNumber: 'ZPT-9901',
        storeId: STORE_ID,
        storeName: 'FreshMart Supermarket',
        pickupLat: 17.4368,
        pickupLng: 78.4479,
        customerId: CUSTOMER_ID,
        deliveryLabel: 'Home',
        deliveryArea: 'Ameerpet',
        deliveryAddressLine: 'SECRET FLAT 404, MAITRIVANAM ROAD',
        deliveryLat: 17.4375,
        deliveryLng: 78.4483,
      },
    });

    // 3. Before acceptance, exact customer address & coords are REDACTED
    const offeredList = await request(app)
      .get('/api/v1/delivery/partner/assignments')
      .set('Authorization', `Bearer ${nearToken}`);
    expect(offeredList.status).toBe(200);
    expect(offeredList.body.assignments).toHaveLength(1);
    expect(offeredList.body.assignments[0].deliveryAddressLine).toBe('[Protected until offer is accepted]');
    expect(offeredList.body.assignments[0].deliveryLat).toBeNull();
    const firstAssignmentId = offeredList.body.assignments[0].id as string;

    // 4. First partner declines -> expands from 2km to 5km and offers to Begumpet partner (3km)
    const decl = await request(app)
      .post(`/api/v1/delivery/partner/assignments/${firstAssignmentId}/decline`)
      .set('Authorization', `Bearer ${nearToken}`);
    expect(decl.status).toBe(200);
    expect(decl.body.reassigned).toBe(true);
    expect(decl.body.nextPartnerId).toBe(PARTNER_FAR_ID);

    // 5. Begumpet partner accepts -> NOW full customer delivery address is revealed
    const acc = await request(app)
      .post(`/api/v1/delivery/partner/assignments/${firstAssignmentId}/accept`)
      .set('Authorization', `Bearer ${farToken}`);
    expect(acc.status).toBe(200);
    expect(acc.body.assignment.status).toBe('ACCEPTED');
    expect(acc.body.assignment.deliveryAddressLine).toBe('SECRET FLAT 404, MAITRIVANAM ROAD');
    expect(acc.body.assignment.deliveryLat).toBe(17.4375);

    // 6. Progress through PICKED_UP -> OUT_FOR_DELIVERY -> DELIVERED (post-delivery redacts PII again)
    await request(app)
      .post(`/api/v1/delivery/partner/assignments/${firstAssignmentId}/status`)
      .set('Authorization', `Bearer ${farToken}`)
      .send({ status: 'PICKED_UP' })
      .expect(200);

    await request(app)
      .post('/api/v1/delivery/partner/location')
      .set('Authorization', `Bearer ${farToken}`)
      .send({ lat: 17.441, lng: 78.455, assignmentId: firstAssignmentId })
      .expect(200);

    const track = await request(app)
      .get(`/api/v1/delivery/orders/${orderId}/tracking`)
      .set('Authorization', `Bearer ${custToken}`);
    expect(track.status).toBe(200);
    expect(track.body.tracking.liveLocation.lat).toBe(17.441);

    await request(app)
      .post(`/api/v1/delivery/partner/assignments/${firstAssignmentId}/status`)
      .set('Authorization', `Bearer ${farToken}`)
      .send({ status: 'OUT_FOR_DELIVERY' })
      .expect(200);

    const done = await request(app)
      .post(`/api/v1/delivery/partner/assignments/${firstAssignmentId}/status`)
      .set('Authorization', `Bearer ${farToken}`)
      .send({ status: 'DELIVERED' });
    expect(done.status).toBe(200);
    expect(done.body.assignment.deliveryAddressLine).toBeNull();
    expect(done.body.assignment.addressStatus).toBe('ARCHIVED');
    expect(done.body.assignment.deliveryLat).toBeNull();

    // 7. Reject simulated GPS movement when disabled (default / prod)
    const simBlocked = await request(app)
      .post('/api/v1/delivery/partner/location')
      .set('Authorization', `Bearer ${farToken}`)
      .send({ lat: 17.442, lng: 78.456, source: 'SIMULATOR' });
    expect(simBlocked.status).toBe(403);
    expect(simBlocked.body.error.code).toBe('SIMULATOR_DISABLED');

    // 8. Admin approves Deepak Sharma -> can now go ONLINE_AVAILABLE
    await request(app)
      .patch(`/api/v1/delivery/admin/partners/${PARTNER_PENDING_ID}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ approvalStatus: 'APPROVED' })
      .expect(200);
    await request(app)
      .put('/api/v1/delivery/partner/availability')
      .set('Authorization', `Bearer ${pendingToken}`)
      .send({ status: 'ONLINE_AVAILABLE' })
      .expect(200);
  });
});
