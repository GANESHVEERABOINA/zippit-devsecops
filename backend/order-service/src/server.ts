import { PrismaClient } from '@prisma/client';
import { loadConfig } from './config/env.js';
import { createAuthManager, createLogger, createMetrics, createRabbitManager, initTracing } from './lib/infra.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.serviceName, config.appVersion, config.logLevel);
  const tracing = initTracing(config.otelEnabled, config.serviceName, config.appVersion, config.otelExporterEndpoint, config.otelSamplingRatio, logger);
  const metrics = createMetrics(config.serviceName);
  const prisma = new PrismaClient();
  const auth = await createAuthManager(config);

  let rabbitConnected = false;
  const { app, orderService } = createApp({
    config,
    prisma,
    logger,
    metrics,
    auth,
    isRabbitConnected: () => rabbitConnected,
  });

  const rabbit = createRabbitManager(config.rabbitmqUrl, config.serviceName, (env) => orderService.handleDomainEvent(env), logger);
  rabbitConnected = rabbit.isConnected();

  const outboxTimer = config.rabbitmqUrl
    ? setInterval(async () => {
        rabbitConnected = rabbit.isConnected();
        if (!rabbitConnected) return;
        const pending = await prisma.outboxEvent
          .findMany({ where: { publishedAt: null, attempts: { lt: 5 } }, take: 25, orderBy: { createdAt: 'asc' } })
          .catch(() => []);
        for (const evt of pending) {
          try {
            await rabbit.publish(evt.eventType, evt.correlationId, evt.payload as Record<string, unknown>, evt.eventId);
            await prisma.outboxEvent.update({ where: { id: evt.id }, data: { publishedAt: new Date() } });
          } catch (err) {
            await prisma.outboxEvent.update({
              where: { id: evt.id },
              data: { attempts: { increment: 1 }, lastError: (err as Error).message },
            });
          }
        }
      }, 2000)
    : undefined;

  const sweepTimer = setInterval(() => {
    void orderService.sweepExpiredConfirmations().catch((err) => logger.warn({ err }, 'Confirmation sweep error'));
  }, 15_000);
  sweepTimer.unref();

  const server = app.listen(config.port, config.host, () => logger.info({ port: config.port }, 'order-service listening'));
  const shutdown = async () => {
    if (outboxTimer) clearInterval(outboxTimer);
    clearInterval(sweepTimer);
    server.close(async () => {
      await Promise.allSettled([rabbit.close(), prisma.$disconnect(), tracing.shutdown()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${(err as Error).message}\n`);
  process.exit(1);
});
