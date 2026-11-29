import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import pino, { type Logger } from 'pino';
import client from 'prom-client';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import amqp, { type ConfirmChannel, type ChannelModel, type ConsumeMessage } from 'amqplib';
import { SignJWT, jwtVerify, decodeJwt, importPKCS8, importSPKI, type KeyLike } from 'jose';
import type { AppConfig } from '../config/env.js';

export class AppError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string, public readonly details?: unknown) {
    super(message);
    this.name = 'AppError';
  }
}
export class ValidationError extends AppError { constructor(msg: string, details?: unknown) { super(400, 'VALIDATION_ERROR', msg, details); } }
export class UnauthorizedError extends AppError { constructor(msg = 'Authentication required') { super(401, 'UNAUTHORIZED', msg); } }
export class ForbiddenError extends AppError { constructor(msg = 'Forbidden') { super(403, 'FORBIDDEN', msg); } }
export class NotFoundError extends AppError { constructor(msg = 'Not found') { super(404, 'NOT_FOUND', msg); } }
export class ConflictError extends AppError { constructor(msg: string, code = 'CONFLICT', details?: unknown) { super(409, code, msg, details); } }

export function createLogger(serviceName: string, version: string, level = 'info') {
  return pino({
    level, base: { service: serviceName, version }, timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (l) => ({ severity: l.toUpperCase() }) },
    redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-service-token"]'], censor: '[REDACTED]' },
  });
}

export function createMetrics(serviceName: string) {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service: serviceName });
  client.collectDefaultMetrics({ register: registry });
  return {
    registry,
    httpRequestsTotal: new client.Counter({ name: 'http_requests_total', help: 'HTTP requests', labelNames: ['method', 'route', 'status'], registers: [registry] }),
    httpRequestDurationSeconds: new client.Histogram({ name: 'http_request_duration_seconds', help: 'Latency', labelNames: ['method', 'route', 'status'], buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5], registers: [registry] }),
    httpErrorsTotal: new client.Counter({ name: 'http_errors_total', help: 'Errors', labelNames: ['method', 'route', 'status'], registers: [registry] }),
    activeRequests: new client.Gauge({ name: 'http_active_requests', help: 'Active requests', registers: [registry] }),
    ordersProcessedTotal: new client.Counter({ name: 'zippit_orders_total', help: 'Orders by status transition', labelNames: ['status'], registers: [registry] }),
    sagaRetriesTotal: new client.Counter({ name: 'zippit_workflow_retries_total', help: 'Downstream retries', labelNames: ['target'], registers: [registry] }),
  };
}
export type ServiceMetrics = ReturnType<typeof createMetrics>;

export function initTracing(enabled: boolean, serviceName: string, version: string, endpoint: string | undefined, samplingRatio: number, logger: Logger) {
  if (!enabled || !endpoint) return { shutdown: async () => {} };
  try {
    process.env.OTEL_TRACES_SAMPLER ??= 'parentbased_traceidratio';
    process.env.OTEL_TRACES_SAMPLER_ARG ??= String(samplingRatio);
    const sdk = new NodeSDK({ resource: defaultResource().merge(resourceFromAttributes({ 'service.name': serviceName, 'service.version': version })), traceExporter: new OTLPTraceExporter({ url: endpoint }), instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation()] });
    sdk.start();
    return { shutdown: async () => { await sdk.shutdown().catch(() => {}); } };
  } catch (err) { logger.warn({ err }, 'Tracing unavailable'); return { shutdown: async () => {} }; }
}

export interface DomainEventEnvelope {
  eventId: string; eventType: string; eventVersion: string; occurredAt: string; correlationId: string; producer: string; payload: Record<string, unknown>;
}

export function createRabbitManager(rabbitmqUrl: string | undefined, producer: string, onEvent: (e: DomainEventEnvelope) => Promise<void>, logger: Logger) {
  let conn: ChannelModel | null = null;
  let pubCh: ConfirmChannel | null = null;
  let closing = false;
  async function connect() {
    if (!rabbitmqUrl || closing) return;
    try {
      conn = await amqp.connect(rabbitmqUrl, { timeout: 3000 });
      conn.on('close', () => { pubCh = null; conn = null; if (!closing) setTimeout(() => void connect(), 3000).unref(); });
      pubCh = await conn.createConfirmChannel();
      await pubCh.assertExchange('zippit.events', 'topic', { durable: true });
      await pubCh.assertExchange('zippit.dlx', 'topic', { durable: true });
      const ch = await conn.createChannel();
      await ch.prefetch(10);
      await ch.assertQueue('order.events.q.dlq', { durable: true });
      await ch.bindQueue('order.events.q.dlq', 'zippit.dlx', 'order.#');
      await ch.assertQueue('order.events.q', { durable: true, deadLetterExchange: 'zippit.dlx', deadLetterRoutingKey: 'order.dlq' });
      for (const rk of ['payment.succeeded', 'payment.failed', 'payment.refunded', 'delivery.assigned', 'delivery.accepted', 'delivery.picked_up', 'delivery.status_updated', 'delivery.completed']) {
        await ch.bindQueue('order.events.q', 'zippit.events', rk);
      }
      await ch.consume('order.events.q', async (msg: ConsumeMessage | null) => {
        if (!msg) return;
        try {
          await onEvent(JSON.parse(msg.content.toString('utf8')) as DomainEventEnvelope);
          ch.ack(msg);
        } catch (err) { logger.error({ err: (err as Error).message }, 'Order event consumer error'); ch.nack(msg, false, false); }
      });
    } catch (err) { logger.warn({ err: (err as Error).message }, 'RabbitMQ unavailable'); }
  }
  if (rabbitmqUrl) void connect();
  return {
    async publish(eventType: string, correlationId: string, payload: Record<string, unknown>, eventId: string = crypto.randomUUID()) {
      if (!pubCh) throw new Error('RabbitMQ unavailable');
      const env = { eventId, eventType, eventVersion: '1.0', occurredAt: new Date().toISOString(), correlationId, producer, payload };
      await new Promise<void>((res, rej) => pubCh!.publish('zippit.events', eventType, Buffer.from(JSON.stringify(env)), { persistent: true }, (e) => (e ? rej(e) : res())));
    },
    isConnected: () => Boolean(pubCh),
    close: async () => { closing = true; await pubCh?.close().catch(() => {}); await conn?.close().catch(() => {}); },
  };
}

export interface AccessTokenClaims {
  sub: string; role: 'CUSTOMER' | 'ADMIN' | 'STORE_OWNER' | 'DELIVERY_PARTNER';
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'SUSPENDED'; mfaVerified: boolean; email: string;
}
declare module 'express-serve-static-core' {
  interface Request { auth?: AccessTokenClaims; callerService?: string; requestId: string; correlationId: string; }
}
const detectAlg = (pem: string): 'RS256' | 'EdDSA' => (pem.length < 400 ? 'EdDSA' : 'RS256');

export async function createAuthManager(config: AppConfig) {
  const userKeys = new Map<string, KeyLike>();
  userKeys.set('default', await importSPKI(config.jwtPublicKey, detectAlg(config.jwtPublicKey)));
  for (const [kid, pem] of Object.entries(config.jwtAdditionalPublicKeys)) userKeys.set(kid, await importSPKI(pem, detectAlg(pem)));
  const internalPrivAlg = detectAlg(config.internalServicePrivateKey);
  const internalPriv = await importPKCS8(config.internalServicePrivateKey, internalPrivAlg);
  const serviceKeys = new Map<string, KeyLike>();
  for (const [svc, pem] of Object.entries(config.internalServicePublicKeys)) serviceKeys.set(svc, await importSPKI(pem, detectAlg(pem)));

  return {
    async verifyUserToken(token: string): Promise<AccessTokenClaims> {
      const { payload } = await jwtVerify(token, async (h) => (h.kid ? userKeys.get(h.kid) : undefined) ?? userKeys.get('default')!, { issuer: config.jwtIssuer, audience: config.jwtAudience, algorithms: ['RS256', 'EdDSA'] });
      return { sub: String(payload.sub), role: payload.role as AccessTokenClaims['role'], status: payload.status as AccessTokenClaims['status'], mfaVerified: Boolean(payload.mfaVerified), email: String(payload.email ?? '') };
    },
    async signServiceToken(targetAudience: string) {
      return new SignJWT({ svc: config.serviceName })
        .setProtectedHeader({ alg: internalPrivAlg, kid: config.serviceName, typ: 'JWT' })
        .setSubject(config.serviceName).setIssuer('zippit-internal').setAudience(targetAudience)
        .setIssuedAt().setJti(crypto.randomUUID()).setExpirationTime('60s').sign(internalPriv);
    },
    async verifyServiceToken(token: string, expectedAudience: string) {
      const decoded = decodeJwt(token);
      const { payload } = await jwtVerify(token, async (h) => {
        const caller = typeof h.kid === 'string' ? h.kid : String(decoded.sub ?? '');
        const pub = serviceKeys.get(caller);
        if (!pub) throw new Error('Untrusted caller');
        return pub;
      }, { issuer: 'zippit-internal', audience: expectedAudience, algorithms: ['RS256', 'EdDSA'] });
      return { callerService: String(payload.sub) };
    },
  };
}
export type AuthManager = Awaited<ReturnType<typeof createAuthManager>>;

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction) {
  const reqId = req.header('x-request-id'); const corrId = req.header('x-correlation-id');
  req.requestId = reqId && reqId.length <= 128 ? reqId : crypto.randomUUID();
  req.correlationId = corrId && corrId.length <= 128 ? corrId : req.requestId;
  res.setHeader('X-Request-Id', req.requestId); res.setHeader('X-Correlation-Id', req.correlationId);
  next();
}
export function requireUserAuth(v: AuthManager) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const h = req.header('authorization'); if (!h?.startsWith('Bearer ')) { next(new UnauthorizedError()); return; }
    try {
      const c = await v.verifyUserToken(h.slice(7).trim());
      if (c.status === 'SUSPENDED') { next(new ForbiddenError('Account suspended')); return; }
      if (c.role === 'ADMIN' && !c.mfaVerified) { next(new ForbiddenError('Admin MFA required')); return; }
      req.auth = c; next();
    } catch { next(new UnauthorizedError('Invalid or expired access token')); }
  };
}
export function requireRoles(...roles: AccessTokenClaims['role'][]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth || !roles.includes(req.auth.role)) { next(new ForbiddenError('Insufficient privileges')); return; }
    next();
  };
}
export function requireInternalCaller(v: AuthManager, svc: string, allowed: string[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const t = req.header('x-service-token'); if (!t) { next(new UnauthorizedError('Missing X-Service-Token')); return; }
    try {
      const { callerService } = await v.verifyServiceToken(t, svc);
      if (!allowed.includes(callerService)) { next(new ForbiddenError('Unauthorized caller service')); return; }
      req.callerService = callerService; next();
    } catch { next(new UnauthorizedError('Invalid X-Service-Token')); }
  };
}
