import { PrismaClient } from '@prisma/client';
import { loadConfig } from './config/env.js';
import { createAuthVerifier, createLogger, createMetrics, createRabbitPublisher, initTracing } from './lib/infra.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.serviceName, config.appVersion, config.logLevel);
  const tracing = initTracing(config.otelEnabled, config.serviceName, config.appVersion, config.otelExporterEndpoint, config.otelSamplingRatio, logger);
  const metrics = createMetrics(config.serviceName);
  const prisma = new PrismaClient();
  const rabbit = createRabbitPublisher(config.rabbitmqUrl, config.serviceName, logger);
  const verifier = await createAuthVerifier(config);
  const { app, inventoryService } = createApp({ config, prisma, logger, metrics, verifier, isRabbitConnected: () => rabbit.isConnected() });

  const expiryTimer = setInterval(() => {
    void inventoryService.sweepExpiredReservations().catch((err) => logger.warn({ err: (err as Error).message }, 'Reservation expiry sweep error'));
  }, 5000);

  const outboxTimer = config.rabbitmqUrl
    ? setInterval(async () => {
        if (!rabbit.isConnected()) return;
        const pending = await prisma.outboxEvent.findMany({ where: { publishedAt: null, attempts: { lt: 5 } }, take: 25, orderBy: { createdAt: 'asc' } }).catch(() => []);
        for (const evt of pending) {
          try {
            await rabbit.publish(evt.eventType, evt.correlationId, evt.payload as Record<string, unknown>, evt.eventId);
            await prisma.outboxEvent.update({ where: { id: evt.id }, data: { publishedAt: new Date() } });
          } catch (err) {
            await prisma.outboxEvent.update({ where: { id: evt.id }, data: { attempts: { increment: 1 }, lastError: (err as Error).message } });
          }
        }
      }, 2000)
    : undefined;

  const server = app.listen(config.port, config.host, () => logger.info({ port: config.port }, 'inventory-service listening'));
  const shutdown = async () => {
    clearInterval(expiryTimer);
    if (outboxTimer) clearInterval(outboxTimer);
    server.close(async () => {
      await Promise.allSettled([rabbit.close(), prisma.$disconnect(), tracing.shutdown()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => { process.stderr.write(`Fatal error: ${(err as Error).message}\n`); process.exit(1); });
