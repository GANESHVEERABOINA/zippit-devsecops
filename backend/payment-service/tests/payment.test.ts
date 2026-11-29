import crypto from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { SignJWT, importPKCS8 } from 'jose';
import type { PrismaClient, PaymentStatus } from '@prisma/client';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createAuthVerifier, createMetrics } from '../src/lib/infra.js';
import { calculateFinancialSplit } from '../src/services/payment.service.js';

describe('Payment Service Commission, Idempotency & Isolation Suite', () => {
  const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const svcKp = crypto.generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

  const policy = {
    id: crypto.randomUUID(),
    code: 'DEFAULT',
    deliveryChargePaise: 3000,
    freeDeliveryThresholdPaise: 59900,
    platformFeePaise: 500,
    storeCommissionBps: 1000,
    updatedBy: null,
    updatedAt: new Date(),
  };
  const payments: Array<Record<string, unknown> & { id: string; orderId: string; idempotencyKey: string; status: PaymentStatus; storeId: string; storeOwnerUserId: string; customerTotalPaise: number; subtotalPaise: number; storeCommissionPaise: number; storeNetSettlementPaise: number; partnerCompensationPaise: number; platformFeePaise: number; platformGrossRevPaise: number }> = [];
  const refunds: Array<Record<string, unknown>> = [];
  const settlements: Array<Record<string, unknown> & { orderId: string; storeOwnerUserId: string; netSettlementPaise: number; platformGrossPaise: number }> = [];
  const earnings: Array<Record<string, unknown> & { orderId: string; partnerUserId: string; compensationPaise: number }> = [];

  const memPrisma = {
    $queryRaw: async () => [{ ok: 1 }],
    $transaction: async <T>(fn: (tx: PrismaClient) => Promise<T>) => fn(memPrisma as unknown as PrismaClient),
    feePolicy: {
      findUnique: async () => policy,
      create: async ({ data }: { data: typeof policy }) => data,
      update: async ({ data }: { data: Partial<typeof policy> }) => Object.assign(policy, data),
    },
    paymentTransaction: {
      findUnique: async ({ where }: { where: { orderId?: string; idempotencyKey?: string } }) => {
        const p = payments.find((x) => (where.orderId && x.orderId === where.orderId) || (where.idempotencyKey && x.idempotencyKey === where.idempotencyKey));
        if (!p) return null;
        return { ...p, refund: refunds.find((r) => r.orderId === p.orderId) ?? null };
      },
      create: async ({ data }: { data: (typeof payments)[number] }) => { payments.push(data); return data; },
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof payments)[number]> }) => {
        const idx = payments.findIndex((p) => p.id === where.id);
        payments[idx] = { ...payments[idx]!, ...data };
        return payments[idx]!;
      },
      findMany: async () => payments,
    },
    refundRecord: { create: async ({ data }: { data: Record<string, unknown> }) => { refunds.push(data); return data; } },
    storeSettlement: {
      findUnique: async ({ where }: { where: { orderId: string } }) => settlements.find((s) => s.orderId === where.orderId) ?? null,
      create: async ({ data }: { data: (typeof settlements)[number] }) => { settlements.push(data); return data; },
      findMany: async ({ where }: { where?: { storeOwnerUserId?: string } }) =>
        settlements.filter((s) => !where?.storeOwnerUserId || s.storeOwnerUserId === where.storeOwnerUserId),
    },
    partnerEarning: {
      create: async ({ data }: { data: (typeof earnings)[number] }) => { earnings.push(data); return data; },
      findMany: async ({ where }: { where?: { partnerUserId?: string } }) =>
        earnings.filter((e) => !where?.partnerUserId || e.partnerUserId === where.partnerUserId),
    },
    outboxEvent: { create: async ({ data }: { data: Record<string, unknown> }) => data },
  };

  let app: ReturnType<typeof createApp>['app'];

  async function signInternal(caller = 'order-service') {
    const pk = await importPKCS8(svcKp.privateKey, 'EdDSA');
    return new SignJWT({ svc: caller }).setProtectedHeader({ alg: 'EdDSA', kid: caller }).setSubject(caller).setIssuer('zippit-internal').setAudience('payment-service').setExpirationTime('1m').sign(pk);
  }
  async function signUser(sub: string, role: string) {
    const pk = await importPKCS8(kp.privateKey, 'RS256');
    return new SignJWT({ role, status: 'ACTIVE', mfaVerified: role === 'ADMIN', email: `${sub}@zippit.local` })
      .setProtectedHeader({ alg: 'RS256' }).setSubject(sub).setIssuer('zippit-auth').setAudience('zippit-api').setExpirationTime('10m').sign(pk);
  }

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test', port: 0, host: '127.0.0.1', serviceName: 'payment-service', appVersion: '1.0.0', logLevel: 'silent',
      databaseUrl: 'postgresql://test:test@localhost:5432/zippit_payments', jwtIssuer: 'zippit-auth', jwtAudience: 'zippit-api',
      jwtPublicKey: kp.publicKey, jwtAdditionalPublicKeys: {}, internalServicePublicKeys: { 'order-service': svcKp.publicKey },
      corsAllowedOrigins: ['http://localhost:3000'], trustProxyHops: 1, otelEnabled: false, otelSamplingRatio: 0,
    };
    app = createApp({ config, prisma: memPrisma as unknown as PrismaClient, logger: pino({ level: 'silent' }), metrics: createMetrics('pay-test'), verifier: await createAuthVerifier(config), isRabbitConnected: () => false }).app;
  });

  it('computes exact ₹500 commission & fee math in integer paise', () => {
    const split = calculateFinancialSplit(50000, { deliveryChargePaise: 3000, platformFeePaise: 500, storeCommissionBps: 1000 });
    expect(split).toEqual({
      subtotalPaise: 50000,
      deliveryChargePaise: 3000,
      platformFeePaise: 500,
      customerTotalPaise: 53500,
      storeCommissionBps: 1000,
      storeCommissionPaise: 5000,
      storeNetSettlementPaise: 45000,
      partnerCompensationPaise: 3000,
      platformGrossRevPaise: 5500,
    });

    const freeSplit = calculateFinancialSplit(65000, {
      deliveryChargePaise: 3000,
      freeDeliveryThresholdPaise: 59900,
      platformFeePaise: 500,
      storeCommissionBps: 1000,
    });
    expect(freeSplit.deliveryChargePaise).toBe(0);
    expect(freeSplit.customerTotalPaise).toBe(65500);
    expect(freeSplit.partnerCompensationPaise).toBe(3000);
    expect(freeSplit.storeNetSettlementPaise + freeSplit.partnerCompensationPaise + freeSplit.platformGrossRevPaise).toBe(
      freeSplit.customerTotalPaise,
    );
  });

  it('enforces idempotent payments, idempotent settlements, and store financial isolation', async () => {
    const svcTok = await signInternal();
    const orderId = crypto.randomUUID();
    const owner1 = '20000000-0000-4000-8000-000000000001';
    const owner2 = '20000000-0000-4000-8000-000000000002';

    const p1 = await request(app).post('/api/v1/payments/internal/simulate').set('X-Service-Token', svcTok).send({
      orderId, customerId: crypto.randomUUID(), storeId: crypto.randomUUID(), storeOwnerUserId: owner1,
      subtotalPaise: 50000, method: 'UPI_SIM', idempotencyKey: 'idem-1',
    });
    const p2 = await request(app).post('/api/v1/payments/internal/simulate').set('X-Service-Token', svcTok).send({
      orderId, customerId: crypto.randomUUID(), storeId: crypto.randomUUID(), storeOwnerUserId: owner1,
      subtotalPaise: 50000, method: 'UPI_SIM', idempotencyKey: 'idem-1',
    });
    expect(p1.status).toBe(200);
    expect(p2.body.idempotentReplay).toBe(true);

    const s1 = await request(app).post('/api/v1/payments/internal/settle').set('X-Service-Token', svcTok).send({
      orderId, partnerId: crypto.randomUUID(), partnerUserId: '30000000-0000-4000-8000-000000000001',
    });
    const s2 = await request(app).post('/api/v1/payments/internal/settle').set('X-Service-Token', svcTok).send({
      orderId, partnerId: crypto.randomUUID(), partnerUserId: '30000000-0000-4000-8000-000000000001',
    });
    expect(s1.status).toBe(200);
    expect(s2.body.idempotentReplay).toBe(true);
    expect(settlements).toHaveLength(1);

    // Store Owner 2 must see 0 settlements from Store Owner 1
    const owner2Tok = await signUser(owner2, 'STORE_OWNER');
    const o2Res = await request(app).get('/api/v1/payments/store/settlements').set('Authorization', `Bearer ${owner2Tok}`);
    expect(o2Res.status).toBe(200);
    expect(o2Res.body.settlements).toHaveLength(0);
  });
});
