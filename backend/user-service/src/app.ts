import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import type { AppConfig } from './config/env.js';
import { AppError } from './lib/errors.js';
import type { ServiceMetrics } from './lib/metrics.js';
import { requestContextMiddleware, type AuthVerifier } from './lib/auth.js';
import { UserService } from './services/user.service.js';
import { createUserRouter } from './routes/user.routes.js';
import { createOpsRouter } from './routes/ops.routes.js';
import { buildOpenApiSpec } from './openapi.js';

export function createApp(deps: {
  config: AppConfig;
  prisma: PrismaClient;
  logger: Logger;
  metrics: ServiceMetrics;
  verifier: AuthVerifier;
  isRabbitConnected: () => boolean;
}) {
  const { config, prisma, logger, metrics, verifier, isRabbitConnected } = deps;
  const app = express();
  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => (!origin || config.corsAllowedOrigins.includes(origin) ? cb(null, true) : cb(new AppError(403, 'CORS_BLOCKED', 'Origin blocked'))),
      credentials: true,
    }),
  );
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

  const userService = new UserService(prisma, metrics);

  app.use(
    createOpsRouter(
      config.serviceName,
      config.appVersion,
      metrics,
      {
        checkDatabase: async () => {
          try {
            await prisma.$queryRaw`SELECT 1`;
            return true;
          } catch {
            return false;
          }
        },
        checkRabbitMq: isRabbitConnected,
      },
      buildOpenApiSpec(config.appVersion),
    ),
  );

  app.use('/api/v1/users', createUserRouter(userService, verifier, config.serviceName));

  app.use((_req: Request, res: Response) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message, correlationId: req.correlationId } });
      return;
    }
    logger.error({ err, correlationId: req.correlationId }, 'Unhandled error in user-service');
    res.status(500).json({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred', correlationId: req.correlationId } });
  });

  return { app, userService };
}
