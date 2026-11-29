import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import pino, { type Logger } from 'pino';
import client from 'prom-client';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { jwtVerify, importSPKI, type KeyLike } from 'jose';
import type { AppConfig } from '../config/env.js';

export class AppError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string, public readonly details?: unknown) {
    super(message);
    this.name = 'AppError';
  }
}
export class UnauthorizedError extends AppError { constructor(msg = 'Authentication required') { super(401, 'UNAUTHORIZED', msg); } }
export class ForbiddenError extends AppError { constructor(msg = 'Forbidden') { super(403, 'FORBIDDEN', msg); } }

export function createLogger(serviceName: string, version: string, level = 'info') {
  return pino({
    level,
    base: { service: serviceName, version },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (l) => ({ severity: l.toUpperCase() }) },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-csrf-token"]', 'req.headers["x-service-token"]'],
      censor: '[REDACTED]',
    },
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
    upstreamRequestsTotal: new client.Counter({ name: 'zippit_gateway_upstream_requests_total', help: 'Upstream proxy calls', labelNames: ['upstream', 'status'], registers: [registry] }),
  };
}
export type ServiceMetrics = ReturnType<typeof createMetrics>;

export function initTracing(enabled: boolean, serviceName: string, version: string, endpoint: string | undefined, samplingRatio: number, logger: Logger) {
  if (!enabled || !endpoint) return { shutdown: async () => {} };
  try {
    process.env.OTEL_TRACES_SAMPLER ??= 'parentbased_traceidratio';
    process.env.OTEL_TRACES_SAMPLER_ARG ??= String(samplingRatio);
    const sdk = new NodeSDK({
      resource: defaultResource().merge(resourceFromAttributes({ 'service.name': serviceName, 'service.version': version })),
      traceExporter: new OTLPTraceExporter({ url: endpoint }),
      instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation()],
    });
    sdk.start();
    return { shutdown: async () => { await sdk.shutdown().catch(() => {}); } };
  } catch (err) {
    logger.warn({ err }, 'Tracing unavailable');
    return { shutdown: async () => {} };
  }
}

export interface AccessTokenClaims {
  sub: string;
  role: 'CUSTOMER' | 'ADMIN' | 'STORE_OWNER' | 'DELIVERY_PARTNER';
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'SUSPENDED';
  mfaVerified: boolean;
  email: string;
}

declare module 'express-serve-static-core' {
  interface Request { auth?: AccessTokenClaims; requestId: string; correlationId: string; }
}
const detectAlg = (pem: string): 'RS256' | 'EdDSA' => (pem.length < 400 ? 'EdDSA' : 'RS256');

export async function createAuthVerifier(config: AppConfig) {
  const userKeys = new Map<string, KeyLike>();
  userKeys.set('default', await importSPKI(config.jwtPublicKey, detectAlg(config.jwtPublicKey)));
  for (const [kid, pem] of Object.entries(config.jwtAdditionalPublicKeys)) userKeys.set(kid, await importSPKI(pem, detectAlg(pem)));
  return {
    async verifyUserToken(token: string): Promise<AccessTokenClaims> {
      const { payload } = await jwtVerify(token, async (h) => (h.kid ? userKeys.get(h.kid) : undefined) ?? userKeys.get('default')!, {
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
        algorithms: ['RS256', 'EdDSA'],
      });
      return {
        sub: String(payload.sub),
        role: payload.role as AccessTokenClaims['role'],
        status: payload.status as AccessTokenClaims['status'],
        mfaVerified: Boolean(payload.mfaVerified),
        email: String(payload.email ?? ''),
      };
    },
  };
}
export type AuthVerifier = Awaited<ReturnType<typeof createAuthVerifier>>;

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction) {
  const reqId = req.header('x-request-id');
  const corrId = req.header('x-correlation-id');
  req.requestId = reqId && reqId.length <= 128 ? reqId : crypto.randomUUID();
  req.correlationId = corrId && corrId.length <= 128 ? corrId : req.requestId;
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('X-Correlation-Id', req.correlationId);
  next();
}
