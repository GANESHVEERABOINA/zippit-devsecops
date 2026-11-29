import client from 'prom-client';

export interface ServiceMetrics {
  registry: client.Registry;
  httpRequestsTotal: client.Counter<'method' | 'route' | 'status'>;
  httpRequestDurationSeconds: client.Histogram<'method' | 'route' | 'status'>;
  httpErrorsTotal: client.Counter<'method' | 'route' | 'status'>;
  activeRequests: client.Gauge;
  eventsProcessedTotal: client.Counter<'event_type' | 'outcome'>;
}

export function createMetrics(serviceName: string): ServiceMetrics {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service: serviceName });
  client.collectDefaultMetrics({ register: registry });

  return {
    registry,
    httpRequestsTotal: new client.Counter({
      name: 'http_requests_total',
      help: 'Total HTTP requests',
      labelNames: ['method', 'route', 'status'],
      registers: [registry],
    }),
    httpRequestDurationSeconds: new client.Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration seconds',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
      registers: [registry],
    }),
    httpErrorsTotal: new client.Counter({
      name: 'http_errors_total',
      help: 'Total HTTP errors',
      labelNames: ['method', 'route', 'status'],
      registers: [registry],
    }),
    activeRequests: new client.Gauge({
      name: 'http_active_requests',
      help: 'Active HTTP requests',
      registers: [registry],
    }),
    eventsProcessedTotal: new client.Counter({
      name: 'zippit_events_processed_total',
      help: 'Domain events processed',
      labelNames: ['event_type', 'outcome'],
      registers: [registry],
    }),
  };
}
