import { PrismaClient } from '@prisma/client';
import { loadConfig } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { createMetrics } from './lib/metrics.js';
import { initTracing } from './lib/tracing.js';
import { createAuthVerifier } from './lib/auth.js';
import { startRabbitConsumer } from './lib/rabbitmq.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.serviceName, config.appVersion, config.logLevel);
  const tracing = initTracing(config.otelEnabled, config.serviceName, config.appVersion, config.otelExporterEndpoint, config.otelSamplingRatio, logger);
  const metrics = createMetrics(config.serviceName);
  const prisma = new PrismaClient();
  const verifier = await createAuthVerifier(config);

  let rabbitConnected = false;
  const { app, userService } = createApp({
    config,
    prisma,
    logger,
    metrics,
    verifier,
    isRabbitConnected: () => rabbitConnected,
  });

  const rabbit = startRabbitConsumer(
    config.rabbitmqUrl,
    (evt) => userService.handleDomainEvent(evt),
    logger,
  );
  rabbitConnected = rabbit.isConnected();

  const server = app.listen(config.port, config.host, () => {
    logger.info({ port: config.port, host: config.host }, 'user-service listening');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    server.close(async () => {
      await Promise.allSettled([rabbit.close(), prisma.$disconnect(), tracing.shutdown()]);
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
