import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import type { AppConfig } from './config/env.js';
import { AppError } from './lib/errors.js';
import type { ServiceMetrics } from './lib/metrics.js';
import type { JwtKeyManager } from './lib/crypto.js';
import type { RateLimiterStore } from './lib/rateLimit.js';
import type { RabbitPublisher } from './lib/rabbitmq.js';
import { AuthService } from './services/auth.service.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createOpsRouter } from './routes/ops.routes.js';
import { requestContextMiddleware } from './middleware/auth.middleware.js';
import { buildOpenApiSpec } from './openapi.js';

export interface AppDependencies {
  config: AppConfig;
  prisma: PrismaClient;
  logger: Logger;
  metrics: ServiceMetrics;
  keyManager: JwtKeyManager;
  rateLimiter: RateLimiterStore;
  rabbitPublisher: RabbitPublisher;
}

export function createApp(deps: AppDependencies) {
  const { config, prisma, logger, metrics, keyManager, rateLimiter, rabbitPublisher } = deps;
  const app = express();

  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsAllowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, 'CORS_BLOCKED', 'Origin not allowed'));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '256kb' }));
  app.use(cookieParser());
  app.use(requestContextMiddleware);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as Request).requestId,
      customProps: (req) => ({ correlationId: (req as Request).correlationId }),
    }),
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    metrics.activeRequests.inc();
    res.on('finish', () => {
      metrics.activeRequests.dec();
      const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
      const route = req.route?.path ? String(req.route.path) : req.path;
      const labels = { method: req.method, route, status: String(res.statusCode) };
      metrics.httpRequestsTotal.inc(labels);
      metrics.httpRequestDurationSeconds.observe(labels, durationSec);
      if (res.statusCode >= 400) {
        metrics.httpErrorsTotal.inc(labels);
      }
    });
    next();
  });

  const authService = new AuthService(prisma, config, keyManager, metrics, logger, rateLimiter);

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
        checkRedis: () => rateLimiter.ping(),
        checkRabbitMq: () => rabbitPublisher.isConnected(),
      },
      buildOpenApiSpec(config.appVersion),
    ),
  );

  app.use('/api/v1/auth', createAuthRouter(authService, keyManager, rateLimiter, config));

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } });
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          correlationId: req.correlationId,
        },
      });
      return;
    }
    logger.error({ err, correlationId: req.correlationId }, 'Unhandled error in auth-service');
    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
        correlationId: req.correlationId,
      },
    });
  });

  return app;
}
