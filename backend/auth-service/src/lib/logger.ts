import pino, { type Logger } from 'pino';

export function createLogger(serviceName: string, version: string, level = 'info'): Logger {
  return pino({
    level,
    base: {
      service: serviceName,
      version,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ severity: label.toUpperCase() }),
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-service-token"]',
        'req.headers["x-csrf-token"]',
        'password',
        'passwordHash',
        'refreshToken',
        'accessToken',
        'token',
        'mfaSecret',
        'totpCode',
        'secret',
        '*.password',
        '*.passwordHash',
        '*.refreshToken',
        '*.accessToken',
        '*.mfaSecret',
      ],
      censor: '[REDACTED]',
    },
  });
}
