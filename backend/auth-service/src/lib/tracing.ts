import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import type { Logger } from 'pino';

export interface TracingHandle {
  shutdown: () => Promise<void>;
}

export function initTracing(
  enabled: boolean,
  serviceName: string,
  version: string,
  endpoint: string | undefined,
  samplingRatio: number,
  logger: Logger,
): TracingHandle {
  if (!enabled || !endpoint) {
    return { shutdown: async () => {} };
  }

  try {
    process.env.OTEL_TRACES_SAMPLER ??= 'parentbased_traceidratio';
    process.env.OTEL_TRACES_SAMPLER_ARG ??= String(samplingRatio);
    const sdk = new NodeSDK({
      resource: defaultResource().merge(
        resourceFromAttributes({
          'service.name': serviceName,
          'service.version': version,
        }),
      ),
      traceExporter: new OTLPTraceExporter({ url: endpoint }),
      instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation()],
    });
    sdk.start();
    logger.info({ endpoint, samplingRatio }, 'OpenTelemetry tracing initialized');
    return {
      shutdown: async () => {
        await sdk.shutdown().catch((err) => logger.warn({ err }, 'Tracing shutdown failed gracefully'));
      },
    };
  } catch (err) {
    logger.warn({ err }, 'Optional OpenTelemetry setup failed; continuing without tracing');
    return { shutdown: async () => {} };
  }
}
