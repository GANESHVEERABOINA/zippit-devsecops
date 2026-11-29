import crypto from 'node:crypto';
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { SignJWT, importPKCS8 } from 'jose';
import { loadConfig } from '../src/config/env.js';
import { createAuthVerifier, createLogger, createMetrics } from '../src/lib/infra.js';
import { createRateLimiterStore } from '../src/lib/rateLimit.js';
import { createApp, type ProxyFetcher } from '../src/app.js';

const userKeys = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

async function signUser(sub: string, role: 'CUSTOMER' | 'ADMIN', mfaVerified: boolean) {
  const key = await importPKCS8(userKeys.privateKey, 'EdDSA');
  return new SignJWT({ role, status: 'ACTIVE', mfaVerified, email: `${role.toLowerCase()}@zippit.local` })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer('zippit-auth')
    .setAudience('zippit-api')
    .setExpirationTime('10m')
    .sign(key);
}

describe('API Gateway header stripping, internal block, JWT/MFA check, and rate limit', () => {
  let capturedHeaders: Record<string, string> = {};
  let app: ReturnType<typeof createApp>['app'];
  let custToken: string;
  let adminNoMfa: string;

  beforeEach(async () => {
    capturedHeaders = {};
    const config = loadConfig({
      NODE_ENV: 'test',
      JWT_PUBLIC_KEY: userKeys.publicKey,
      RATE_LIMIT_MAX: '10',
      AUTH_RATE_LIMIT_MAX: '5',
      LOG_LEVEL: 'silent',
    });
    const verifier = await createAuthVerifier(config);
    const rateLimiter = createRateLimiterStore(undefined);
    const mockFetch: ProxyFetcher = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/health/live')) {
        return new Response(JSON.stringify({ status: 'alive' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      if (url.includes('/stream')) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('event: connected\ndata: {"status":"connected"}\n\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
      }
      return new Response(JSON.stringify({ ok: true, proxiedUrl: url }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'set-cookie': 'zippit_refresh=abc; HttpOnly; Path=/' },
      });
    };
    app = createApp({
      config,
      logger: createLogger('api-gateway', '1.0.0', 'silent'),
      metrics: createMetrics('api-gateway'),
      verifier,
      rateLimiter,
      fetcher: mockFetch,
    }).app;

    custToken = await signUser('40000000-0000-4000-8000-000000000001', 'CUSTOMER', false);
    adminNoMfa = await signUser('10000000-0000-4000-8000-000000000001', 'ADMIN', false);
  });

  it('strips spoofed identity/service headers, blocks /internal paths, enforces JWT & MFA, and rate limits login', async () => {
    // 1. Block internal service endpoints
    const internalRes = await request(app).get('/api/v1/inventory/internal/reserve').set('Authorization', `Bearer ${custToken}`);
    expect(internalRes.status).toBe(403);
    expect(internalRes.body.error.code).toBe('FORBIDDEN');

    // 2. Reject unauthenticated protected routes
    await request(app).get('/api/v1/orders').expect(401);

    // 3. Reject Admin token without MFA
    await request(app).get('/api/v1/orders/admin').set('Authorization', `Bearer ${adminNoMfa}`).expect(403);

    // 4. Forward authenticated request while stripping untrusted X-User-* / X-Service-* headers
    const okRes = await request(app)
      .get('/api/v1/orders?page=1')
      .set('Authorization', `Bearer ${custToken}`)
      .set('X-User-Id', 'spoofed-admin')
      .set('X-Service-Token', 'forged')
      .set('Idempotency-Key', 'idem-12345678');
    expect(okRes.status).toBe(200);
    expect(capturedHeaders['x-user-id']).toBeUndefined();
    expect(capturedHeaders['x-service-token']).toBeUndefined();
    expect(capturedHeaders['idempotency-key']).toBe('idem-12345678');
    expect(okRes.headers['set-cookie']).toBeDefined();

    // 5. Public catalog route succeeds without token
    await request(app).get('/api/v1/catalog/categories').expect(200);

    // 6. Strict auth rate limit (5 requests/window -> 6th returns 429)
    for (let i = 0; i < 5; i += 1) {
      await request(app).post('/api/v1/auth/login').send({ email: 'a@b.com', password: 'pw' }).expect(200);
    }
    const limited = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.com', password: 'pw' });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');

    // 7. Proxy SSE text/event-stream responses cleanly without buffering errors
    const partnerToken = await signUser('30000000-0000-4000-8000-000000000001', 'CUSTOMER', false);
    const sseRes = await request(app)
      .get('/api/v1/orders/stream')
      .set('Authorization', `Bearer ${partnerToken}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.text).toContain('event: connected');
  });
});
