import crypto from 'node:crypto';
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { SignJWT, importPKCS8 } from 'jose';
import type { PrismaClient } from '@prisma/client';
import { loadConfig } from '../src/config/env.js';
import { createAuthVerifier, createLogger, createMetrics } from '../src/lib/infra.js';
import { createApp } from '../src/app.js';

const userKeys = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const CUST_1 = '40000000-0000-4000-8000-000000000001';
const ADMIN_1 = '10000000-0000-4000-8000-000000000001';
const STORE_1 = '50000000-0000-4000-8000-000000000001';
const ORD_1 = 'a0000000-0000-4000-8000-000000000001';

function createFakeSupportPrisma() {
  const feedbacks = new Map<string, Record<string, unknown>>();
  const tickets = new Map<string, Record<string, unknown>>();
  const disputes = new Map<string, Record<string, unknown>>();
  const auditLogs: Array<Record<string, unknown>> = [];
  const outbox: Array<Record<string, unknown>> = [];
  const api = {
    $queryRaw: async () => [{ '?column?': 1 }],
    $transaction: async <T>(fn: (tx: typeof api) => Promise<T>) => fn(api),
    orderFeedback: {
      findUnique: async ({ where }: { where: { orderId: string } }) => [...feedbacks.values()].find((f) => f.orderId === where.orderId) ?? null,
      findMany: async ({ where }: { where: { customerId?: string; storeId?: string } }) =>
        [...feedbacks.values()].filter((f) => (!where.customerId || f.customerId === where.customerId) && (!where.storeId || f.storeId === where.storeId)),
      create: async ({ data }: { data: Record<string, unknown> }) => { const rec = { ...data, createdAt: new Date() }; feedbacks.set(String(rec.id), rec); return rec; },
    },
    supportTicket: {
      findUnique: async ({ where }: { where: { id: string } }) => tickets.get(where.id) ?? null,
      findMany: async ({ where }: { where?: { requesterId?: string; status?: string } }) =>
        [...tickets.values()].filter((t) => (!where?.requesterId || t.requesterId === where.requesterId) && (!where?.status || t.status === where.status)),
      create: async ({ data }: { data: Record<string, unknown> }) => { const rec = { ...data, createdAt: new Date(), updatedAt: new Date() }; tickets.set(String(rec.id), rec); return rec; },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { const t = tickets.get(where.id)!; Object.assign(t, data); return t; },
    },
    orderDispute: {
      findUnique: async ({ where }: { where: { id: string } }) => disputes.get(where.id) ?? null,
      findMany: async ({ where }: { where?: { raisedById?: string; status?: string } }) =>
        [...disputes.values()].filter((d) => (!where?.raisedById || d.raisedById === where.raisedById) && (!where?.status || d.status === where.status)),
      create: async ({ data }: { data: Record<string, unknown> }) => { const rec = { ...data, approvedRefundPaise: 0, createdAt: new Date(), updatedAt: new Date() }; disputes.set(String(rec.id), rec); return rec; },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { const d = disputes.get(where.id)!; Object.assign(d, data); return d; },
    },
    supportAuditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => { const rec = { ...data, createdAt: new Date() }; auditLogs.push(rec); return rec; },
      findMany: async () => auditLogs,
    },
    outboxEvent: { create: async ({ data }: { data: Record<string, unknown> }) => { outbox.push(data); return data; } },
  };
  return { prisma: api as unknown as PrismaClient, auditLogs, outbox };
}

async function signUser(sub: string, role: 'CUSTOMER' | 'ADMIN') {
  const key = await importPKCS8(userKeys.privateKey, 'EdDSA');
  return new SignJWT({ role, status: 'ACTIVE', mfaVerified: role === 'ADMIN', email: `${role.toLowerCase()}@zippit.local` })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer('zippit-auth')
    .setAudience('zippit-api')
    .setExpirationTime('10m')
    .sign(key);
}

describe('Support Service feedback, disputes, and audited admin resolutions', () => {
  let app: ReturnType<typeof createApp>['app'];
  let auditLogs: Array<Record<string, unknown>>;
  let outbox: Array<Record<string, unknown>>;
  let custToken: string;
  let adminToken: string;

  beforeEach(async () => {
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://u:p@localhost:5432/zippit_support', JWT_PUBLIC_KEY: userKeys.publicKey, LOG_LEVEL: 'silent' });
    const verifier = await createAuthVerifier(config);
    const fakeDb = createFakeSupportPrisma();
    auditLogs = fakeDb.auditLogs;
    outbox = fakeDb.outbox;
    app = createApp({ config, prisma: fakeDb.prisma, logger: createLogger('support-service', '1.0.0', 'silent'), metrics: createMetrics('support-service'), verifier, isRabbitConnected: () => false }).app;
    custToken = await signUser(CUST_1, 'CUSTOMER');
    adminToken = await signUser(ADMIN_1, 'ADMIN');
  });

  it('prevents duplicate feedback per order, enforces dispute bounds, and records admin audit & outbox events', async () => {
    const fb1 = await request(app).post('/api/v1/support/feedback').set('Authorization', `Bearer ${custToken}`).send({
      orderId: ORD_1, storeId: STORE_1, storeRating: 5, deliveryRating: 4, comment: 'Fast delivery',
    });
    expect(fb1.status).toBe(201);
    await request(app).post('/api/v1/support/feedback').set('Authorization', `Bearer ${custToken}`).send({
      orderId: ORD_1, storeId: STORE_1, storeRating: 3, deliveryRating: 3,
    }).expect(409);

    const dsp = await request(app).post('/api/v1/support/disputes').set('Authorization', `Bearer ${custToken}`).send({
      orderId: ORD_1, storeId: STORE_1, category: 'MISSING_ITEM', description: 'One ghee jar missing', requestedRefundPaise: 12000,
    });
    expect(dsp.status).toBe(201);
    const disputeId = dsp.body.dispute.id as string;

    // Customer cannot resolve disputes
    await request(app).patch(`/api/v1/support/admin/disputes/${disputeId}`).set('Authorization', `Bearer ${custToken}`).send({ status: 'REJECTED', resolutionNote: 'nah' }).expect(403);

    // Admin cannot approve more than requested
    await request(app).patch(`/api/v1/support/admin/disputes/${disputeId}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'RESOLVED_REFUND_APPROVED', approvedRefundPaise: 50000, resolutionNote: 'Too high' }).expect(400);

    // Admin approves ₹120 refund
    const resolved = await request(app).patch(`/api/v1/support/admin/disputes/${disputeId}`).set('Authorization', `Bearer ${adminToken}`).send({
      status: 'RESOLVED_REFUND_APPROVED', approvedRefundPaise: 12000, resolutionNote: 'Verified weight discrepancy',
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.dispute.approvedRefundPaise).toBe(12000);
    expect(auditLogs).toHaveLength(1);
    expect(outbox).toHaveLength(1);
  });
});
