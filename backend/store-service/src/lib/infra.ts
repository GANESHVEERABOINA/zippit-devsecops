import pino from 'pino';
import client from 'prom-client';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { Redis } from 'ioredis';
import amqp, { type ConfirmChannel, type ChannelModel } from 'amqplib';
import crypto from 'node:crypto';
import type { Logger } from 'pino';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) { super(400, 'VALIDATION_ERROR', message, details); }
}
export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', code = 'UNAUTHORIZED') { super(401, code, message); }
}
export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden', code = 'FORBIDDEN') { super(403, code, message); }
}
export class NotFoundError extends AppError {
  constructor(message = 'Store not found') { super(404, 'NOT_FOUND', message); }
}
export class ConflictError extends AppError {
  constructor(message: string) { super(409, 'CONFLICT', message); }
}

export function createLogger(serviceName: string, version: string, level = 'info') {
  return pino({
    level,
    base: { service: serviceName, version },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ severity: label.toUpperCase() }) },
    redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-service-token"]'], censor: '[REDACTED]' },
  });
}

export interface ServiceMetrics {
  registry: client.Registry;
  httpRequestsTotal: client.Counter<'method' | 'route' | 'status'>;
  httpRequestDurationSeconds: client.Histogram<'method' | 'route' | 'status'>;
  httpErrorsTotal: client.Counter<'method' | 'route' | 'status'>;
  activeRequests: client.Gauge;
  cacheHitsTotal: client.Counter<'cache_name'>;
  cacheMissesTotal: client.Counter<'cache_name'>;
}

export function createMetrics(serviceName: string): ServiceMetrics {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service: serviceName });
  client.collectDefaultMetrics({ register: registry });
  return {
    registry,
    httpRequestsTotal: new client.Counter({ name: 'http_requests_total', help: 'HTTP requests', labelNames: ['method', 'route', 'status'], registers: [registry] }),
    httpRequestDurationSeconds: new client.Histogram({ name: 'http_request_duration_seconds', help: 'HTTP latency', labelNames: ['method', 'route', 'status'], buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5], registers: [registry] }),
    httpErrorsTotal: new client.Counter({ name: 'http_errors_total', help: 'HTTP errors', labelNames: ['method', 'route', 'status'], registers: [registry] }),
    activeRequests: new client.Gauge({ name: 'http_active_requests', help: 'Active requests', registers: [registry] }),
    cacheHitsTotal: new client.Counter({ name: 'zippit_cache_hits_total', help: 'Redis cache hits', labelNames: ['cache_name'], registers: [registry] }),
    cacheMissesTotal: new client.Counter({ name: 'zippit_cache_misses_total', help: 'Redis cache misses', labelNames: ['cache_name'], registers: [registry] }),
  };
}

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
    logger.warn({ err }, 'Tracing unavailable; continuing');
    return { shutdown: async () => {} };
  }
}

export interface CacheClient {
  getJson: <T>(key: string) => Promise<T | null>;
  setJson: (key: string, value: unknown, ttlSec: number) => Promise<void>;
  invalidatePrefix: (prefix: string) => Promise<void>;
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
}

export function createCacheClient(redisUrl: string | undefined, logger: Logger): CacheClient {
  if (!redisUrl) {
    return { getJson: async () => null, setJson: async () => {}, invalidatePrefix: async () => {}, ping: async () => false, close: async () => {} };
  }
  const redis = new Redis(redisUrl, { keyPrefix: 'zippit:stores:', maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: true });
  redis.on('error', (err) => logger.warn({ err: err.message }, 'Store Redis cache degraded'));
  return {
    async getJson<T>(key: string) {
      try {
        if (redis.status !== 'ready') await redis.connect().catch(() => {});
        const raw = await redis.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        return null;
      }
    },
    async setJson(key, value, ttlSec) {
      try {
        if (redis.status !== 'ready') return;
        await redis.set(key, JSON.stringify(value), 'EX', ttlSec);
      } catch { /* graceful degradation */ }
    },
    async invalidatePrefix(prefix) {
      try {
        if (redis.status !== 'ready') return;
        const keys = await redis.keys(`zippit:stores:${prefix}*`);
        if (keys.length > 0) {
          const stripped = keys.map((k) => k.replace(/^zippit:stores:/, ''));
          await redis.del(...stripped);
        }
      } catch { /* graceful degradation */ }
    },
    async ping() {
      try { return (await redis.ping()) === 'PONG'; } catch { return false; }
    },
    async close() { await redis.quit().catch(() => redis.disconnect()); },
  };
}

export function createRabbitPublisher(rabbitmqUrl: string | undefined, producer: string, logger: Logger) {
  let conn: ChannelModel | null = null;
  let ch: ConfirmChannel | null = null;
  let closing = false;
  async function connect() {
    if (!rabbitmqUrl || closing) return null;
    if (ch) return ch;
    try {
      conn = await amqp.connect(rabbitmqUrl, { timeout: 3000 });
      conn.on('close', () => { ch = null; conn = null; });
      ch = await conn.createConfirmChannel();
      await ch.assertExchange('zippit.events', 'topic', { durable: true });
      return ch;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'RabbitMQ publisher unavailable');
      return null;
    }
  }
  if (rabbitmqUrl) void connect();
  return {
    async publish(eventType: string, correlationId: string, payload: Record<string, unknown>, eventId: string = crypto.randomUUID()) {
      const c = await connect();
      if (!c) throw new Error('RabbitMQ channel unavailable');
      const env = { eventId, eventType, eventVersion: '1.0', occurredAt: new Date().toISOString(), correlationId, producer, payload };
      await new Promise<void>((res, rej) => c.publish('zippit.events', eventType, Buffer.from(JSON.stringify(env)), { persistent: true }, (e) => (e ? rej(e) : res())));
    },
    isConnected: () => Boolean(ch),
    close: async () => { closing = true; await ch?.close().catch(() => {}); await conn?.close().catch(() => {}); },
  };
}
