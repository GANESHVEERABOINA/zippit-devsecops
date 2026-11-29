import { PrismaClient } from '@prisma/client';
import { loadConfig } from './config/env.js';
import { createAuthVerifier, createLogger, createMetrics, createRabbitConsumer, initTracing } from './lib/infra.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.serviceName, config.appVersion, config.logLevel);
  const tracing = initTracing(config.otelEnabled, config.serviceName, config.appVersion, config.otelExporterEndpoint, config.otelSamplingRatio, logger);
  const metrics = createMetrics(config.serviceName);
  const prisma = new PrismaClient();
  const verifier = await createAuthVerifier(config);

  let rabbitConnected = false;
  const { app, notificationService } = createApp({ config, prisma, logger, metrics, verifier, isRabbitConnected: () => rabbitConnected });
  const rabbit = createRabbitConsumer(config.rabbitmqUrl, (e) => notificationService.handleDomainEvent(e), logger);
  rabbitConnected = rabbit.isConnected();

  const server = app.listen(config.port, config.host, () => logger.info({ port: config.port }, 'notification-service listening'));
  const shutdown = async () => {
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
