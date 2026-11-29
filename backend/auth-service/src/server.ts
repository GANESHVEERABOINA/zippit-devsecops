import { PrismaClient } from '@prisma/client';
import { loadConfig } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { createMetrics } from './lib/metrics.js';
import { initTracing } from './lib/tracing.js';
import { createJwtKeyManager } from './lib/crypto.js';
import { createRateLimiterStore } from './lib/rateLimit.js';
import { createRabbitPublisher } from './lib/rabbitmq.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.serviceName, config.appVersion, config.logLevel);
  const tracing = initTracing(
    config.otelEnabled,
    config.serviceName,
    config.appVersion,
    config.otelExporterEndpoint,
    config.otelSamplingRatio,
    logger,
  );
  const metrics = createMetrics(config.serviceName);
  const prisma = new PrismaClient();
  const keyManager = await createJwtKeyManager(config);
  const rateLimiter = createRateLimiterStore(config.redisUrl, logger);
  const rabbitPublisher = createRabbitPublisher(config.rabbitmqUrl, config.serviceName, logger);

  let outboxTimer: NodeJS.Timeout | undefined;
  if (config.rabbitmqUrl) {
    outboxTimer = setInterval(async () => {
      if (!rabbitPublisher.isConnected()) return;
      try {
        const pending = await prisma.outboxEvent.findMany({
          where: { publishedAt: null, attempts: { lt: 5 } },
          orderBy: { createdAt: 'asc' },
          take: 25,
        });
        for (const evt of pending) {
          try {
            await rabbitPublisher.publish(
              evt.eventType,
              evt.correlationId,
              evt.payload as Record<string, unknown>,
              evt.eventId,
            );
            await prisma.outboxEvent.update({
              where: { id: evt.id },
              data: { publishedAt: new Date() },
            });
          } catch (err) {
            metrics.outboxPublishFailuresTotal.inc({ event_type: evt.eventType });
            await prisma.outboxEvent.update({
              where: { id: evt.id },
              data: { attempts: { increment: 1 }, lastError: (err as Error).message },
            });
          }
        }
      } catch (err) {
        logger.warn({ err: (err as Error).message }, 'Outbox poll cycle skipped');
      }
    }, 2000);
  }

  const app = createApp({ config, prisma, logger, metrics, keyManager, rateLimiter, rabbitPublisher });
  const server = app.listen(config.port, config.host, () => {
    logger.info({ port: config.port, host: config.host }, 'auth-service listening');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    if (outboxTimer) clearInterval(outboxTimer);
    server.close(async () => {
      await Promise.allSettled([
        rabbitPublisher.close(),
        rateLimiter.close(),
        prisma.$disconnect(),
        tracing.shutdown(),
      ]);
      logger.info('auth-service shutdown complete');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  process.stderr.write(`Fatal startup error: ${(err as Error).message}\n`);
  process.exit(1);
});
