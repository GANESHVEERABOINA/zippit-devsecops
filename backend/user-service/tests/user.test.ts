import crypto from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { SignJWT, importPKCS8 } from 'jose';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createMetrics } from '../src/lib/metrics.js';
import { createAuthVerifier } from '../src/lib/auth.js';

function createMemPrisma() {
  const profiles: Array<Record<string, unknown>> = [];
  const addresses: Array<Record<string, unknown>> = [];
  const processedEvents: Array<Record<string, unknown>> = [];
  const db = {
    $queryRaw: async () => [{ ok: 1 }],
    $transaction: async <T>(fn: (tx: PrismaClient) => Promise<T>) => fn(db as unknown as PrismaClient),
    userProfile: {
      findUnique: async ({ where }: { where: { userId: string } }) => {
        const p = profiles.find((r) => r.userId === where.userId);
        if (!p) return null;
        return { ...p, addresses: addresses.filter((a) => a.userId === where.userId) };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { ...data, createdAt: new Date(), updatedAt: new Date() };
        profiles.push(rec);
        return { ...rec, addresses: [] };
      },
      upsert: async ({ where, create, update }: { where: { userId: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const idx = profiles.findIndex((r) => r.userId === where.userId);
        if (idx === -1) {
          const rec = { ...create, createdAt: new Date(), updatedAt: new Date() };
          profiles.push(rec);
          return rec;
        }
        profiles[idx] = { ...profiles[idx]!, ...update, updatedAt: new Date() };
        return profiles[idx]!;
      },
      update: async ({ where, data }: { where: { userId: string }; data: Record<string, unknown> }) => {
        const idx = profiles.findIndex((r) => r.userId === where.userId);
        profiles[idx] = { ...profiles[idx]!, ...data, updatedAt: new Date() };
        return profiles[idx]!;
      },
      findMany: async () => profiles,
      count: async () => profiles.length,
    },
    address: {
      findMany: async ({ where }: { where: { userId: string } }) => addresses.filter((a) => a.userId === where.userId),
      findUnique: async ({ where }: { where: { id: string } }) => addresses.find((a) => a.id === where.id) ?? null,
      updateMany: async ({ where, data }: { where: { userId: string }; data: Record<string, unknown> }) => {
        for (const a of addresses) {
          if (a.userId === where.userId) Object.assign(a, data);
        }
        return { count: 1 };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { ...data, createdAt: new Date(), updatedAt: new Date() };
        addresses.push(rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const idx = addresses.findIndex((a) => a.id === where.id);
        addresses[idx] = { ...addresses[idx]!, ...data };
        return addresses[idx]!;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = addresses.findIndex((a) => a.id === where.id);
        if (idx !== -1) addresses.splice(idx, 1);
      },
    },
    processedEvent: {
      findUnique: async ({ where }: { where: { eventId: string } }) =>
        processedEvents.find((e) => e.eventId === where.eventId) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        processedEvents.push(data);
        return data;
      },
    },
  };
  return { db, profiles, addresses, processedEvents };
}

describe('User Service Tenant Isolation & Address Suite', () => {
  const kp = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const svcKp = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const mem = createMemPrisma();
  let app: ReturnType<typeof createApp>['app'];
  let userService: ReturnType<typeof createApp>['userService'];

  async function signUserJwt(sub: string, role: string) {
    const pk = await importPKCS8(kp.privateKey, 'RS256');
    return new SignJWT({ role, status: 'ACTIVE', mfaVerified: role === 'ADMIN', email: `${sub}@zippit.local` })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(sub)
      .setIssuer('zippit-auth')
      .setAudience('zippit-api')
      .setExpirationTime('10m')
      .sign(pk);
  }

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test',
      port: 0,
      host: '127.0.0.1',
      serviceName: 'user-service',
      appVersion: '1.0.0',
      logLevel: 'silent',
      databaseUrl: 'postgresql://test:test@localhost:5432/zippit_users',
      jwtIssuer: 'zippit-auth',
      jwtAudience: 'zippit-api',
      jwtPublicKey: kp.publicKey,
      jwtAdditionalPublicKeys: {},
      internalServicePublicKeys: { 'order-service': svcKp.publicKey },
      corsAllowedOrigins: ['http://localhost:3000'],
      trustProxyHops: 1,
      otelEnabled: false,
      otelSamplingRatio: 0,
    };
    const verifier = await createAuthVerifier(config);
    const built = createApp({
      config,
      prisma: mem.db as unknown as PrismaClient,
      logger: pino({ level: 'silent' }),
      metrics: createMetrics('user-service-test'),
      verifier,
      isRabbitConnected: () => false,
    });
    app = built.app;
    userService = built.userService;
  });

  it('prevents Customer B from modifying or deleting Customer A address (BOLA)', async () => {
    const custA = '40000000-0000-4000-8000-000000000001';
    const custB = '40000000-0000-4000-8000-000000000002';
    const tokA = await signUserJwt(custA, 'CUSTOMER');
    const tokB = await signUserJwt(custB, 'CUSTOMER');

    const created = await request(app)
      .post('/api/v1/users/me/addresses')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        label: 'Home',
        recipient: 'Aarav Mehta',
        phone: '+919000030001',
        line1: 'Flat 202, Ameerpet Enclave',
        area: 'Ameerpet',
        pincode: '500016',
        latitude: 17.4375,
        longitude: 78.4482,
        isDefault: true,
      });
    expect(created.status).toBe(201);
    const addrId = created.body.address.id;

    const hijackPatch = await request(app)
      .patch(`/api/v1/users/me/addresses/${addrId}`)
      .set('Authorization', `Bearer ${tokB}`)
      .send({ label: 'Hacked' });
    expect(hijackPatch.status).toBe(403);

    const hijackDelete = await request(app)
      .delete(`/api/v1/users/me/addresses/${addrId}`)
      .set('Authorization', `Bearer ${tokB}`);
    expect(hijackDelete.status).toBe(403);
  });

  it('requires signed X-Service-Token on internal address endpoint and handles idempotent events', async () => {
    const unauthInternal = await request(app).get(
      '/api/v1/users/internal/40000000-0000-4000-8000-000000000001/addresses/41000000-0000-4000-8000-000000000001',
    );
    expect(unauthInternal.status).toBe(401);

    const eventId = crypto.randomUUID();
    const evt = {
      eventId,
      eventType: 'user.created',
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      correlationId: crypto.randomUUID(),
      producer: 'auth-service',
      payload: { userId: '40000000-0000-4000-8000-000000000009', email: 'c9@zippit.local', fullName: 'Nikhil Varma', role: 'CUSTOMER' },
    };
    await userService.handleDomainEvent(evt);
    await userService.handleDomainEvent(evt); // Duplicate delivery must be ignored safely
    expect(mem.processedEvents).toHaveLength(1);
  });
});
