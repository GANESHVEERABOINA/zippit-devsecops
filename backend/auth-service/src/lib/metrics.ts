import client from 'prom-client';

export interface ServiceMetrics {
  registry: client.Registry;
  httpRequestsTotal: client.Counter<'method' | 'route' | 'status'>;
  httpRequestDurationSeconds: client.Histogram<'method' | 'route' | 'status'>;
  httpErrorsTotal: client.Counter<'method' | 'route' | 'status'>;
  activeRequests: client.Gauge;
  authOperationsTotal: client.Counter<'operation' | 'outcome'>;
  outboxPublishFailuresTotal: client.Counter<'event_type'>;
}

export function createMetrics(serviceName: string): ServiceMetrics {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service: serviceName });
  client.collectDefaultMetrics({ register: registry });

  const httpRequestsTotal = new client.Counter({
    name: 'http_requests_total',
    help: 'Total HTTP requests processed',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });

  const httpRequestDurationSeconds = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [registry],
  });

  const httpErrorsTotal = new client.Counter({
    name: 'http_errors_total',
    help: 'Total HTTP error responses',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });

  const activeRequests = new client.Gauge({
    name: 'http_active_requests',
    help: 'Currently active in-flight HTTP requests',
    registers: [registry],
  });

  const authOperationsTotal = new client.Counter({
    name: 'zippit_auth_operations_total',
    help: 'Total authentication & MFA operations by bounded operation and outcome',
    labelNames: ['operation', 'outcome'],
    registers: [registry],
  });

  const outboxPublishFailuresTotal = new client.Counter({
    name: 'zippit_outbox_publish_failures_total',
    help: 'Outbox RabbitMQ publishing failures',
    labelNames: ['event_type'],
    registers: [registry],
  });

  return {
    registry,
    httpRequestsTotal,
    httpRequestDurationSeconds,
    httpErrorsTotal,
    activeRequests,
    authOperationsTotal,
    outboxPublishFailuresTotal,
  };
}
