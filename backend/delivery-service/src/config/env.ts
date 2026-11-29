import fs from 'node:fs';
import { z } from 'zod';

function resolveSecretValue(inlineValue?: string, filePath?: string): string | undefined {
  if (inlineValue && inlineValue.trim().length > 0) return inlineValue.replace(/\\n/g, '\n');
  if (filePath && filePath.trim().length > 0 && fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8').trim();
  return undefined;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5008),
  HOST: z.string().min(1).default('0.0.0.0'),
  SERVICE_NAME: z.string().min(1).default('delivery-service'),
  APP_VERSION: z.string().min(1).default('1.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  RABBITMQ_URL: z.string().optional(),
  OFFER_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(300).default(30),
  ALLOW_DEV_GPS_SIMULATION: z.string().optional().transform((v) => v === 'true'),
  JWT_ISSUER: z.string().min(1).default('zippit-auth'),
  JWT_AUDIENCE: z.string().min(1).default('zippit-api'),
  JWT_PUBLIC_KEY: z.string().optional(),
  JWT_PUBLIC_KEY_FILE: z.string().optional(),
  JWT_ADDITIONAL_PUBLIC_KEYS_JSON: z.string().default('{}'),
  INTERNAL_SERVICE_PRIVATE_KEY: z.string().optional(),
  INTERNAL_SERVICE_PRIVATE_KEY_FILE: z.string().optional(),
  INTERNAL_SERVICE_PUBLIC_KEYS_JSON: z.string().default('{}'),
  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:8080'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  OTEL_ENABLED: z.string().optional().transform((v) => v === 'true'),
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
  rabbitmqUrl?: string;
  offerTimeoutSeconds: number;
  allowDevGpsSimulation: boolean;
  jwtIssuer: string;
  jwtAudience: string;
  jwtPublicKey: string;
  jwtAdditionalPublicKeys: Record<string, string>;
  internalServicePrivateKey?: string;
  internalServicePublicKeys: Record<string, string>;
  corsAllowedOrigins: string[];
  trustProxyHops: number;
  otelEnabled: boolean;
  otelExporterEndpoint?: string;
  otelSamplingRatio: number;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) throw new Error(`Invalid config: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  const d = parsed.data;
  const jwtPublicKey = resolveSecretValue(d.JWT_PUBLIC_KEY, d.JWT_PUBLIC_KEY_FILE);
  if (!jwtPublicKey) throw new Error('JWT_PUBLIC_KEY or JWT_PUBLIC_KEY_FILE required');
  return {
    nodeEnv: d.NODE_ENV,
    port: d.PORT,
    host: d.HOST,
    serviceName: d.SERVICE_NAME,
    appVersion: d.APP_VERSION,
    logLevel: d.LOG_LEVEL,
    databaseUrl: d.DATABASE_URL,
    rabbitmqUrl: d.RABBITMQ_URL || undefined,
    offerTimeoutSeconds: d.OFFER_TIMEOUT_SECONDS,
    allowDevGpsSimulation: d.NODE_ENV !== 'production' && d.ALLOW_DEV_GPS_SIMULATION,
    jwtIssuer: d.JWT_ISSUER,
    jwtAudience: d.JWT_AUDIENCE,
    jwtPublicKey,
    jwtAdditionalPublicKeys: z.record(z.string(), z.string()).parse(JSON.parse(d.JWT_ADDITIONAL_PUBLIC_KEYS_JSON)),
    internalServicePrivateKey: resolveSecretValue(d.INTERNAL_SERVICE_PRIVATE_KEY, d.INTERNAL_SERVICE_PRIVATE_KEY_FILE),
    internalServicePublicKeys: z.record(z.string(), z.string()).parse(JSON.parse(d.INTERNAL_SERVICE_PUBLIC_KEYS_JSON)),
    corsAllowedOrigins: d.CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    trustProxyHops: d.TRUST_PROXY_HOPS,
    otelEnabled: d.OTEL_ENABLED,
    otelExporterEndpoint: d.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelSamplingRatio: d.OTEL_SAMPLING_RATIO,
  };
}
