import fs from 'node:fs';
import { z } from 'zod';

function resolveSecretValue(inlineValue?: string, filePath?: string): string | undefined {
  if (inlineValue && inlineValue.trim().length > 0) {
    return inlineValue.replace(/\\n/g, '\n');
  }
  if (filePath && filePath.trim().length > 0 && fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, 'utf8').trim();
  }
  return undefined;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5001),
  HOST: z.string().min(1).default('0.0.0.0'),
  SERVICE_NAME: z.string().min(1).default('auth-service'),
  APP_VERSION: z.string().min(1).default('1.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  RABBITMQ_URL: z.string().optional(),
  JWT_ISSUER: z.string().min(1).default('zippit-auth'),
  JWT_AUDIENCE: z.string().min(1).default('zippit-api'),
  JWT_KEY_ID: z.string().min(1).default('zippit-auth-k1'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().min(300).max(2592000).default(604800),
  JWT_PRIVATE_KEY: z.string().optional(),
  JWT_PRIVATE_KEY_FILE: z.string().optional(),
  JWT_PUBLIC_KEY: z.string().optional(),
  JWT_PUBLIC_KEY_FILE: z.string().optional(),
  JWT_ADDITIONAL_PUBLIC_KEYS_JSON: z.string().default('{}'),
  INTERNAL_SERVICE_PRIVATE_KEY: z.string().optional(),
  INTERNAL_SERVICE_PRIVATE_KEY_FILE: z.string().optional(),
  INTERNAL_SERVICE_PUBLIC_KEYS_JSON: z.string().default('{}'),
  MFA_ENCRYPTION_KEY: z.string().optional(),
  MFA_ENCRYPTION_KEY_FILE: z.string().optional(),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  CORS_ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:8080'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  OTEL_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  OTEL_SAMPLING_RATIO: z.coerce.number().min(0).max(1).default(0.1),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
  serviceName: string;
  appVersion: string;
  logLevel: string;
  databaseUrl: string;
  redisUrl?: string;
  rabbitmqUrl?: string;
  jwtIssuer: string;
  jwtAudience: string;
  jwtKeyId: string;
  jwtAccessTtlSeconds: number;
  jwtRefreshTtlSeconds: number;
  jwtPrivateKey: string;
  jwtPublicKey: string;
  jwtAdditionalPublicKeys: Record<string, string>;
  internalServicePrivateKey: string;
  internalServicePublicKeys: Record<string, string>;
  mfaEncryptionKey: string;
  cookieSecure: boolean;
  corsAllowedOrigins: string[];
  trustProxyHops: number;
  otelEnabled: boolean;
  otelExporterEndpoint?: string;
  otelSamplingRatio: number;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid startup configuration: ${issues}`);
  }
  const d = parsed.data;
  const jwtPrivateKey = resolveSecretValue(d.JWT_PRIVATE_KEY, d.JWT_PRIVATE_KEY_FILE);
  const jwtPublicKey = resolveSecretValue(d.JWT_PUBLIC_KEY, d.JWT_PUBLIC_KEY_FILE);
  const internalServicePrivateKey = resolveSecretValue(
    d.INTERNAL_SERVICE_PRIVATE_KEY,
    d.INTERNAL_SERVICE_PRIVATE_KEY_FILE,
  );
  const mfaEncryptionKey = resolveSecretValue(d.MFA_ENCRYPTION_KEY, d.MFA_ENCRYPTION_KEY_FILE);

  if (!jwtPrivateKey || !jwtPublicKey) {
    throw new Error('Invalid startup configuration: JWT_PRIVATE_KEY and JWT_PUBLIC_KEY (or *_FILE) are required');
  }
  if (!internalServicePrivateKey) {
    throw new Error('Invalid startup configuration: INTERNAL_SERVICE_PRIVATE_KEY (or *_FILE) is required');
  }
  if (!mfaEncryptionKey) {
    throw new Error('Invalid startup configuration: MFA_ENCRYPTION_KEY (or *_FILE) is required');
  }

  let jwtAdditionalPublicKeys: Record<string, string> = {};
  let internalServicePublicKeys: Record<string, string> = {};
  try {
    jwtAdditionalPublicKeys = z.record(z.string(), z.string()).parse(JSON.parse(d.JWT_ADDITIONAL_PUBLIC_KEYS_JSON));
    internalServicePublicKeys = z.record(z.string(), z.string()).parse(JSON.parse(d.INTERNAL_SERVICE_PUBLIC_KEYS_JSON));
  } catch {
    throw new Error('Invalid startup configuration: key map JSON must be a flat { key: pem } object');
  }

  return {
    nodeEnv: d.NODE_ENV,
    port: d.PORT,
    host: d.HOST,
    serviceName: d.SERVICE_NAME,
    appVersion: d.APP_VERSION,
    logLevel: d.LOG_LEVEL,
    databaseUrl: d.DATABASE_URL,
    redisUrl: d.REDIS_URL || undefined,
    rabbitmqUrl: d.RABBITMQ_URL || undefined,
    jwtIssuer: d.JWT_ISSUER,
    jwtAudience: d.JWT_AUDIENCE,
    jwtKeyId: d.JWT_KEY_ID,
    jwtAccessTtlSeconds: d.JWT_ACCESS_TTL_SECONDS,
    jwtRefreshTtlSeconds: d.JWT_REFRESH_TTL_SECONDS,
    jwtPrivateKey,
    jwtPublicKey,
    jwtAdditionalPublicKeys,
    internalServicePrivateKey,
    internalServicePublicKeys,
    mfaEncryptionKey,
    cookieSecure: d.COOKIE_SECURE,
    corsAllowedOrigins: d.CORS_ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustProxyHops: d.TRUST_PROXY_HOPS,
    otelEnabled: d.OTEL_ENABLED,
    otelExporterEndpoint: d.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelSamplingRatio: d.OTEL_SAMPLING_RATIO,
  };
}
