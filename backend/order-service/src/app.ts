import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import type { AppConfig } from './config/env.js';
import { AppError, requestContextMiddleware, type AuthManager, type ServiceMetrics } from './lib/infra.js';
import { createHttpOrderClients, type OrderClients } from './services/clients.js';
import { OrderService } from './services/order.service.js';
import { createOrderRouter } from './routes/order.routes.js';

export function createApp(deps: {
  config: AppConfig;
  prisma: PrismaClient;
  logger: Logger;
  metrics: ServiceMetrics;
  auth: AuthManager;
  isRabbitConnected: () => boolean;
  clientsOverride?: OrderClients;
}) {
  const { config, prisma, logger, metrics, auth, isRabbitConnected, clientsOverride } = deps;
  const app = express();
  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: (o, cb) => (!o || config.corsAllowedOrigins.includes(o) ? cb(null, true) : cb(new AppError(403, 'CORS_BLOCKED', 'Origin blocked'))),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '128kb' }));
  app.use(requestContextMiddleware);
  app.use(
    pinoHttp({
      logger,
      genReqId: (r) => (r as Request).requestId,
      customProps: (r) => ({ correlationId: (r as Request).correlationId }),
    }),
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    metrics.activeRequests.inc();
    res.on('finish', () => {
      metrics.activeRequests.dec();
      const labels = {
        method: req.method,
        route: req.route?.path ? String(req.route.path) : req.path,
        status: String(res.statusCode),
      };
      metrics.httpRequestsTotal.inc(labels);
      metrics.httpRequestDurationSeconds.observe(labels, Number(process.hrtime.bigint() - start) / 1e9);
      if (res.statusCode >= 400) metrics.httpErrorsTotal.inc(labels);
    });
    next();
  });

  app.get('/health/live', (_req, res) =>
    res.json({
      status: 'alive',
      service: config.serviceName,
      version: config.appVersion,
      uptimeSeconds: Math.floor(process.uptime()),
    }),
  );

  app.get('/health/ready', async (_req, res) => {
    const dbOk = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ready' : 'not_ready',
      service: config.serviceName,
      version: config.appVersion,
      dependencies: {
        postgresql: { required: true, status: dbOk ? 'up' : 'down' },
        rabbitmq: { required: false, status: isRabbitConnected() ? 'up' : 'down' },
      },
    });
  });

  app.get('/metrics', async (_req, res) => {
    res.setHeader('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  const spec = {
    openapi: '3.0.3',
    info: { title: 'Zippit Order Service API', version: config.appVersion },
    paths: {
      '/api/v1/orders/eligible-stores': { post: { summary: 'Rank eligible Hyderabad stores by price, distance, and fulfillment score' } },
      '/api/v1/orders': {
        get: { summary: 'List customer orders' },
        post: { summary: 'Create idempotent order and reserve store inventory' },
      },
      '/api/v1/orders/{orderId}/pay': { post: { summary: 'Initiate simulated payment for store-accepted order' } },
      '/api/v1/orders/{orderId}/confirm-alternative': { post: { summary: 'Customer explicitly confirms fallback store & changed total' } },
      '/api/v1/orders/store': { get: { summary: 'List orders for authenticated store owner' } },
      '/api/v1/orders/store/{orderId}/confirm': { post: { summary: 'Store confirms physical stock availability' } },
      '/api/v1/orders/store/{orderId}/reject': { post: { summary: 'Store rejects order; releases reservation and suggests alternatives' } },
      '/api/v1/orders/store/{orderId}/fulfillment': { post: { summary: 'Advance order to PREPARING (commits stock) or READY_FOR_PICKUP' } },
    },
  };
  app.get('/api/docs.json', (_req, res) => res.json(spec));
  app.get('/api/docs', (_req, res) =>
    res.type('html').send('<!doctype html><html><body><h1>Zippit Order Service</h1><a href="/api/docs.json">OpenAPI JSON</a></body></html>'),
  );

  const clients = clientsOverride ?? createHttpOrderClients(config, auth, metrics);
  const orderService = new OrderService(prisma, clients, metrics, config.storeConfirmationTimeoutSeconds);
  app.use('/api/v1/orders', createOrderRouter(orderService, auth, config.serviceName));

  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message, correlationId: req.correlationId } });
      return;
    }
    if ((err as { name?: string })?.name === 'ZodError') {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request parameters', correlationId: req.correlationId } });
      return;
    }
    logger.error({ err, correlationId: req.correlationId }, 'Unhandled order-service error');
    res.status(500).json({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'Unexpected error', correlationId: req.correlationId } });
  });

  return { app, orderService };
}
