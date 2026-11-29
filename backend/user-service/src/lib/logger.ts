import pino, { type Logger } from 'pino';

export function createLogger(serviceName: string, version: string, level = 'info'): Logger {
  return pino({
    level,
    base: { service: serviceName, version },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ severity: label.toUpperCase() }) },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-service-token"]',
        'token',
      ],
      censor: '[REDACTED]',
    },
  });
}
