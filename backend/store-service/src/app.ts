import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import type { AppConfig } from './config/env.js';
import { AppError, type CacheClient, type ServiceMetrics } from './lib/infra.js';
import { requestContextMiddleware, type AuthVerifier } from './lib/auth.js';
import { StoreService, type StoreRepository } from './services/store.service.js';
import { createStoreRouter } from './routes/store.routes.js';

export function createApp(deps: {
  config: AppConfig;
  prisma: PrismaClient;
  logger: Logger;
  metrics: ServiceMetrics;
  verifier: AuthVerifier;
  cache: CacheClient;
  isRabbitConnected: () => boolean;
  customNearbyFinder?: StoreRepository['findNearbyRaw'];
}) {
  const { config, prisma, logger, metrics, verifier, cache, isRabbitConnected, customNearbyFinder } = deps;
  const app = express();
  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: (origin, cb) => (!origin || config.corsAllowedOrigins.includes(origin) ? cb(null, true) : cb(new AppError(403, 'CORS_BLOCKED', 'Origin blocked'))), credentials: true }));
  app.use(express.json({ limit: '128kb' }));
  app.use(requestContextMiddleware);
  app.use(pinoHttp({ logger, genReqId: (req) => (req as Request).requestId, customProps: (req) => ({ correlationId: (req as Request).correlationId }) }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    metrics.activeRequests.inc();
    res.on('finish', () => {
      metrics.activeRequests.dec();
      const labels = { method: req.method, route: req.route?.path ? String(req.route.path) : req.path, status: String(res.statusCode) };
      metrics.httpRequestsTotal.inc(labels);
      metrics.httpRequestDurationSeconds.observe(labels, Number(process.hrtime.bigint() - start) / 1e9);
      if (res.statusCode >= 400) metrics.httpErrorsTotal.inc(labels);
    });
    next();
  });

  app.get('/health/live', (_req, res) => res.json({ status: 'alive', service: config.serviceName, version: config.appVersion, uptimeSeconds: Math.floor(process.uptime()) }));
  app.get('/health/ready', async (_req, res) => {
    const dbOk = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);
    const redisOk = await cache.ping();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ready' : 'not_ready',
      service: config.serviceName,
      version: config.appVersion,
      dependencies: { postgresql: { required: true, status: dbOk ? 'up' : 'down' }, redis: { required: false, degradedFallback: true, status: redisOk ? 'up' : 'down' }, rabbitmq: { required: false, status: isRabbitConnected() ? 'up' : 'down' } },
    });
  });
  app.get('/metrics', async (_req, res) => { res.setHeader('Content-Type', metrics.registry.contentType); res.send(await metrics.registry.metrics()); });
  const spec = { openapi: '3.0.3', info: { title: 'Zippit Store Service API', version: config.appVersion }, paths: { '/api/v1/stores/nearby': { get: { summary: 'PostGIS nearby serviceable stores' } }, '/api/v1/stores': { post: { summary: 'Register store partner' } }, '/api/v1/stores/admin/{storeId}/decision': { post: { summary: 'Admin approve/reject/suspend store' } } } };
  app.get('/api/docs.json', (_req, res) => res.json(spec));
  app.get('/api/docs', (_req, res) => res.type('html').send(`<!doctype html><html><body><h1>Zippit Store Service</h1><a href="/api/docs.json">OpenAPI JSON</a></body></html>`));

  const storeService = new StoreService(prisma, cache, metrics, config.defaultStoreRadiusMeters, customNearbyFinder);
  app.use('/api/v1/stores', createStoreRouter(storeService, verifier, config.serviceName));

  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) { res.status(err.statusCode).json({ error: { code: err.code, message: err.message, correlationId: req.correlationId } }); return; }
    logger.error({ err, correlationId: req.correlationId }, 'Unhandled store-service error');
    res.status(500).json({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'Unexpected error', correlationId: req.correlationId } });
  });

  return { app, storeService };
}
