import { loadConfig } from './config/env.js';
import { createAuthVerifier, createLogger, createMetrics, initTracing } from './lib/infra.js';
import { createRateLimiterStore } from './lib/rateLimit.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.serviceName, config.appVersion, config.logLevel);
  const tracing = initTracing(config.otelEnabled, config.serviceName, config.appVersion, config.otelExporterEndpoint, config.otelSamplingRatio, logger);
  const metrics = createMetrics(config.serviceName);
  const verifier = await createAuthVerifier(config);
  const rateLimiter = createRateLimiterStore(config.redisUrl);

  const { app } = createApp({ config, logger, metrics, verifier, rateLimiter });

  const server = app.listen(config.port, config.host, () => logger.info({ port: config.port }, 'api-gateway listening'));
  const shutdown = async () => {
    server.close(async () => {
      await Promise.allSettled([rateLimiter.close(), tracing.shutdown()]);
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
