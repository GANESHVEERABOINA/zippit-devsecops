import crypto from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import type { PrismaClient, UserRole, AccountStatus, AuditOutcome } from '@prisma/client';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createMetrics } from '../src/lib/metrics.js';
import {
  computeTotpCode,
  createJwtKeyManager,
  encryptSecret,
  generateBase32Secret,
  hashPassword,
} from '../src/lib/crypto.js';
import { createRateLimiterStore } from '../src/lib/rateLimit.js';

interface MemUser {
  id: string;
  email: string;
  phone: string | null;
  fullName: string;
  passwordHash: string;
  role: UserRole;
  status: AccountStatus;
  mfaEnabled: boolean;
  mfaSecretEncrypted: string | null;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemRefreshToken {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

function createInMemoryPrisma() {
  const users: MemUser[] = [];
  const refreshTokens: MemRefreshToken[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const outbox: Array<Record<string, unknown>> = [];

  const mock = {
    users,
    refreshTokens,
    auditLogs,
    outbox,
    $queryRaw: async () => [{ '?column?': 1 }],
    $transaction: async <T>(fn: (tx: PrismaClient) => Promise<T>) => fn(mock as unknown as PrismaClient),
    user: {
      findUnique: async ({ where }: { where: { id?: string; email?: string; phone?: string } }) =>
        users.find(
          (u) =>
            (where.id && u.id === where.id) ||
            (where.email && u.email === where.email) ||
            (where.phone && u.phone === where.phone),
        ) ?? null,
      create: async ({ data }: { data: Partial<MemUser> & { email: string; fullName: string; passwordHash: string; role: UserRole } }) => {
        const rec: MemUser = {
          id: data.id ?? crypto.randomUUID(),
          email: data.email,
          phone: data.phone ?? null,
          fullName: data.fullName,
          passwordHash: data.passwordHash,
          role: data.role,
          status: data.status ?? 'ACTIVE',
          mfaEnabled: data.mfaEnabled ?? false,
          mfaSecretEncrypted: data.mfaSecretEncrypted ?? null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        users.push(rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<MemUser> }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx === -1) throw new Error('User not found');
        users[idx] = { ...users[idx]!, ...data, updatedAt: new Date() };
        return users[idx]!;
      },
      findMany: async ({ where, skip = 0, take = 50 }: { where?: { role?: UserRole }; skip?: number; take?: number }) =>
        users.filter((u) => !where?.role || u.role === where.role).slice(skip, skip + take),
      count: async ({ where }: { where?: { role?: UserRole } }) =>
        users.filter((u) => !where?.role || u.role === where.role).length,
    },
    refreshToken: {
      create: async ({ data }: { data: Partial<MemRefreshToken> & { userId: string; tokenHash: string; familyId: string; expiresAt: Date } }) => {
        const rec: MemRefreshToken = {
          id: data.id ?? crypto.randomUUID(),
          userId: data.userId,
          tokenHash: data.tokenHash,
          familyId: data.familyId,
          expiresAt: data.expiresAt,
          revokedAt: null,
          replacedById: null,
          ipAddress: data.ipAddress ?? null,
          userAgent: data.userAgent ?? null,
          createdAt: new Date(),
        };
        refreshTokens.push(rec);
        return rec;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const tok = refreshTokens.find((t) => t.tokenHash === where.tokenHash);
        if (!tok) return null;
        const user = users.find((u) => u.id === tok.userId)!;
        return { ...tok, user };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<MemRefreshToken> }) => {
        const idx = refreshTokens.findIndex((t) => t.id === where.id);
        refreshTokens[idx] = { ...refreshTokens[idx]!, ...data };
        return refreshTokens[idx]!;
      },
      updateMany: async ({ where, data }: { where: { familyId?: string; userId?: string; revokedAt: null }; data: Partial<MemRefreshToken> }) => {
        let count = 0;
        for (let i = 0; i < refreshTokens.length; i += 1) {
          const t = refreshTokens[i]!;
          if (
            (!where.familyId || t.familyId === where.familyId) &&
            (!where.userId || t.userId === where.userId) &&
            t.revokedAt === null
          ) {
            refreshTokens[i] = { ...t, ...data };
            count += 1;
          }
        }
        return { count };
      },
    },
    securityAuditLog: {
      create: async ({ data }: { data: { action: string; outcome: AuditOutcome; resourceType: string; correlationId: string; actorUserId?: string | null } }) => {
        const rec = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
        auditLogs.push(rec);
        return rec;
      },
      findMany: async ({ skip = 0, take = 50 }: { skip?: number; take?: number }) =>
        auditLogs.slice().reverse().slice(skip, skip + take),
      count: async () => auditLogs.length,
    },
    outboxEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
        outbox.push(rec);
        return rec;
      },
    },
  };
  return mock;
}

describe('Auth Service Security & Lifecycle Suite', () => {
  const keypair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const internalPair = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const mfaKey = crypto.randomBytes(32).toString('base64');
  const adminTotpSecret = generateBase32Secret(20);
  const memDb = createInMemoryPrisma();

  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test',
      port: 0,
      host: '127.0.0.1',
      serviceName: 'auth-service',
      appVersion: '1.0.0',
      logLevel: 'silent',
      databaseUrl: 'postgresql://test:test@localhost:5432/zippit_auth',
      jwtIssuer: 'zippit-auth',
      jwtAudience: 'zippit-api',
      jwtKeyId: 'test-k1',
      jwtAccessTtlSeconds: 900,
      jwtRefreshTtlSeconds: 3600,
      jwtPrivateKey: keypair.privateKey,
      jwtPublicKey: keypair.publicKey,
      jwtAdditionalPublicKeys: {},
      internalServicePrivateKey: internalPair.privateKey,
      internalServicePublicKeys: { 'api-gateway': internalPair.publicKey },
      mfaEncryptionKey: mfaKey,
      cookieSecure: false,
      corsAllowedOrigins: ['http://localhost:3000'],
      trustProxyHops: 1,
      otelEnabled: false,
      otelSamplingRatio: 0,
    };

    const logger = pino({ level: 'silent' });
    const metrics = createMetrics('auth-service-test');
    const keyManager = await createJwtKeyManager(config);
    const rateLimiter = createRateLimiterStore(undefined, logger);

    const adminHash = await hashPassword('AdminStrongPass!99');
    memDb.users.push({
      id: '10000000-0000-4000-8000-000000000001',
      email: 'admin@zippit.local',
      phone: '+919000000001',
      fullName: 'Zippit Admin',
      passwordHash: adminHash,
      role: 'ADMIN',
      status: 'ACTIVE',
      mfaEnabled: true,
      mfaSecretEncrypted: encryptSecret(adminTotpSecret, mfaKey),
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    app = createApp({
      config,
      prisma: memDb as unknown as PrismaClient,
      logger,
      metrics,
      keyManager,
      rateLimiter,
      rabbitPublisher: {
        publish: async () => {},
        isConnected: () => false,
        close: async () => {},
      },
    });
  });

  it('rejects public registration attempting ADMIN role', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'attacker@example.com',
      fullName: 'Evil Attacker',
      password: 'Password123!',
      role: 'ADMIN',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ADMIN_REGISTRATION_FORBIDDEN');
  });

  it('creates store owner as PENDING_APPROVAL and blocks normal customer from admin routes', async () => {
    const regStore = await request(app).post('/api/v1/auth/register').send({
      email: 'newstore@hyderabad.local',
      fullName: 'New Store Owner',
      password: 'StorePassword123!',
      role: 'STORE_OWNER',
    });
    expect(regStore.status).toBe(201);
    expect(regStore.body.user.status).toBe('PENDING_APPROVAL');

    const regCust = await request(app).post('/api/v1/auth/register').send({
      email: 'cust1@hyderabad.local',
      fullName: 'Customer One',
      password: 'CustomerPassword123!',
      role: 'CUSTOMER',
    });
    expect(regCust.status).toBe(201);
    expect(regCust.body.user.status).toBe('ACTIVE');

    const loginCust = await request(app).post('/api/v1/auth/login').send({
      email: 'cust1@hyderabad.local',
      password: 'CustomerPassword123!',
    });
    expect(loginCust.status).toBe(200);
    expect(loginCust.body.accessToken).toBeTruthy();

    const adminAttempt = await request(app)
      .get('/api/v1/auth/admin/users')
      .set('Authorization', `Bearer ${loginCust.body.accessToken}`);
    expect(adminAttempt.status).toBe(403);
  });

  it('enforces Admin TOTP MFA and issues MFA-verified tokens', async () => {
    const challengeRes = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@zippit.local',
      password: 'AdminStrongPass!99',
    });
    expect(challengeRes.status).toBe(200);
    expect(challengeRes.body.mfaRequired).toBe(true);
    expect(challengeRes.body.accessToken).toBeUndefined();

    const badVerify = await request(app).post('/api/v1/auth/mfa/verify').send({
      mfaChallengeToken: challengeRes.body.mfaChallengeToken,
      totpCode: '000000',
    });
    expect(badVerify.status).toBe(401);

    const code = computeTotpCode(adminTotpSecret);
    const verifyRes = await request(app).post('/api/v1/auth/mfa/verify').send({
      mfaChallengeToken: challengeRes.body.mfaChallengeToken,
      totpCode: code,
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.accessToken).toBeTruthy();

    const usersRes = await request(app)
      .get('/api/v1/auth/admin/users')
      .set('Authorization', `Bearer ${verifyRes.body.accessToken}`);
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.total).toBeGreaterThanOrEqual(3);
  });

  it('rotates refresh tokens and revokes entire family on reuse', async () => {
    const agent = request.agent(app);
    const loginRes = await agent.post('/api/v1/auth/login').send({
      email: 'cust1@hyderabad.local',
      password: 'CustomerPassword123!',
    });
    expect(loginRes.status).toBe(200);
    const cookiesHeader = loginRes.headers['set-cookie'] as unknown as string[];
    const refreshCookie1 = cookiesHeader.find((c) => c.startsWith('zippit_refresh='))!;
    const csrfCookie1 = cookiesHeader.find((c) => c.startsWith('zippit_csrf='))!;
    const csrfValue1 = csrfCookie1.split(';')[0]!.split('=')[1]!;

    // First legitimate rotation
    const rot1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [refreshCookie1, csrfCookie1])
      .set('X-CSRF-Token', csrfValue1);
    expect(rot1.status).toBe(200);
    const cookies2 = rot1.headers['set-cookie'] as unknown as string[];
    const refreshCookie2 = cookies2.find((c) => c.startsWith('zippit_refresh='))!;
    const csrfCookie2 = cookies2.find((c) => c.startsWith('zippit_csrf='))!;
    const csrfValue2 = csrfCookie2.split(';')[0]!.split('=')[1]!;

    // Replay old refreshCookie1 -> reuse detected!
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [refreshCookie1, csrfCookie1])
      .set('X-CSRF-Token', csrfValue1);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    // Newer cookie in same family must also now be revoked!
    const rot2AfterReuse = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [refreshCookie2, csrfCookie2])
      .set('X-CSRF-Token', csrfValue2);
    expect(rot2AfterReuse.status).toBe(401);
  });

  it('locks account after 5 failed login attempts and exposes operational endpoints', async () => {
    for (let i = 0; i < 5; i += 1) {
      const bad = await request(app).post('/api/v1/auth/login').send({
        email: 'cust1@hyderabad.local',
        password: 'WrongPassword!',
      });
      expect(bad.status).toBe(401);
    }
    const locked = await request(app).post('/api/v1/auth/login').send({
      email: 'cust1@hyderabad.local',
      password: 'CustomerPassword123!',
    });
    expect(locked.status).toBe(401);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');

    const live = await request(app).get('/health/live');
    expect(live.status).toBe(200);
    const metrics = await request(app).get('/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.text).toContain('http_requests_total');
    const jwks = await request(app).get('/api/v1/auth/.well-known/jwks.json');
    expect(jwks.status).toBe(200);
    expect(jwks.body.keys[0].kid).toBe('test-k1');
  });
});
