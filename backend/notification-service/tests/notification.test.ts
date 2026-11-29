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
const CUST_2 = '40000000-0000-4000-8000-000000000002';

function createFakeNotificationPrisma() {
  const notifications = new Map<string, Record<string, unknown>>();
  const processed = new Set<string>();
  return {
    $queryRaw: async () => [{ '?column?': 1 }],
    notification: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { ...data, readAt: null, createdAt: new Date() };
        notifications.set(String(rec.id), rec);
        return rec;
      },
      findUnique: async ({ where }: { where: { id: string } }) => notifications.get(where.id) ?? null,
      findMany: async ({ where }: { where: { userId: string; readAt?: null } }) =>
        [...notifications.values()].filter((n) => n.userId === where.userId && (where.readAt === undefined || n.readAt === null)),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = notifications.get(where.id)!;
        Object.assign(existing, data);
        return existing;
      },
      updateMany: async ({ where, data }: { where: { userId: string; readAt: null }; data: Record<string, unknown> }) => {
        let count = 0;
        for (const n of notifications.values()) {
          if (n.userId === where.userId && n.readAt === null) {
            Object.assign(n, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    processedEvent: {
      findUnique: async ({ where }: { where: { eventId: string } }) => (processed.has(where.eventId) ? { eventId: where.eventId } : null),
      create: async ({ data }: { data: { eventId: string } }) => { processed.add(data.eventId); return data; },
    },
  } as unknown as PrismaClient;
}

async function signUser(sub: string) {
  const key = await importPKCS8(userKeys.privateKey, 'EdDSA');
  return new SignJWT({ role: 'CUSTOMER', status: 'ACTIVE', mfaVerified: false, email: 'cust@zippit.local' })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer('zippit-auth')
    .setAudience('zippit-api')
    .setExpirationTime('10m')
    .sign(key);
}

describe('Notification Service idempotent event consumption and non-blocking failures', () => {
  let app: ReturnType<typeof createApp>['app'];
  let notificationService: ReturnType<typeof createApp>['notificationService'];
  let token1: string;
  let token2: string;

  beforeEach(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/zippit_notifications',
      JWT_PUBLIC_KEY: userKeys.publicKey,
      LOG_LEVEL: 'silent',
    });
    const verifier = await createAuthVerifier(config);
    const built = createApp({
      config,
      prisma: createFakeNotificationPrisma(),
      logger: createLogger('notification-service', '1.0.0', 'silent'),
      metrics: createMetrics('notification-service'),
      verifier,
      isRabbitConnected: () => false,
      externalAdapter: async () => {
        throw new Error('Simulated email gateway outage');
      },
    });
    app = built.app;
    notificationService = built.notificationService;
    token1 = await signUser(CUST_1);
    token2 = await signUser(CUST_2);
  });

  it('creates idempotent notifications on order events, isolates per user, and survives simulated adapter outage', async () => {
    const evtId = crypto.randomUUID();
    await notificationService.handleDomainEvent({
      eventId: evtId,
      eventType: 'order.confirmed',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: 'c1',
      producer: 'order-service',
      payload: { orderId: crypto.randomUUID(), customerId: CUST_1 },
    });
    // Replay same eventId -> should NOT duplicate
    await notificationService.handleDomainEvent({
      eventId: evtId,
      eventType: 'order.confirmed',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: 'c1',
      producer: 'order-service',
      payload: { orderId: crypto.randomUUID(), customerId: CUST_1 },
    });

    const listRes = await request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${token1}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.notifications).toHaveLength(1);
    const notifId = listRes.body.notifications[0].id as string;

    // Cross-user mark-read blocked
    await request(app).patch(`/api/v1/notifications/${notifId}/read`).set('Authorization', `Bearer ${token2}`).expect(403);

    // Owner marks read
    const readRes = await request(app).patch(`/api/v1/notifications/${notifId}/read`).set('Authorization', `Bearer ${token1}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.notification.status).toBe('READ');

    // Non-blocking failure on EMAIL_SIM persists as FAILED without throwing
    const failedEmail = await notificationService.dispatchDraft({
      userId: CUST_1,
      recipientRole: 'CUSTOMER',
      channel: 'EMAIL_SIM',
      eventType: 'partner.approved',
      title: 'Test Email',
      body: 'Body',
    });
    expect(failedEmail.status).toBe('FAILED');
  });
});
