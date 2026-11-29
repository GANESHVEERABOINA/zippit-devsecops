import { PrismaClient } from '@prisma/client';
import { loadConfig } from './config/env.js';
import { createAuthVerifier, createCacheClient, createLogger, createMetrics, initTracing } from './lib/infra.js';
import { createHttpCatalogFetcher } from './services/cart.service.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.serviceName, config.appVersion, config.logLevel);
  const tracing = initTracing(config.otelEnabled, config.serviceName, config.appVersion, config.otelExporterEndpoint, config.otelSamplingRatio, logger);
  const metrics = createMetrics(config.serviceName);
  const prisma = new PrismaClient();
  const cache = createCacheClient(config.redisUrl, logger);
  const verifier = await createAuthVerifier(config);

  const { app } = createApp({ config, prisma, logger, metrics, verifier, cache, fetchListing: createHttpCatalogFetcher(config.catalogServiceUrl) });
  const server = app.listen(config.port, config.host, () => logger.info({ port: config.port }, 'cart-service listening'));
  const shutdown = async () => {
    server.close(async () => {
      await Promise.allSettled([cache.close(), prisma.$disconnect(), tracing.shutdown()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}
main().catch((err) => { process.stderr.write(`Fatal error: ${(err as Error).message}\n`); process.exit(1); });
