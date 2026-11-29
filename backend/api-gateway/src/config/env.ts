import fs from 'node:fs';
import { z } from 'zod';

function resolveSecretValue(inlineValue?: string, filePath?: string): string | undefined {
  if (inlineValue && inlineValue.trim().length > 0) return inlineValue.replace(/\\n/g, '\n');
  if (filePath && filePath.trim().length > 0 && fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8').trim();
  return undefined;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().min(1).default('0.0.0.0'),
  SERVICE_NAME: z.string().min(1).default('api-gateway'),
  APP_VERSION: z.string().min(1).default('1.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: z.string().optional(),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(10000).default(120),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(1000).default(20),
  AUTH_SERVICE_URL: z.string().url().default('http://localhost:5001'),
  USER_SERVICE_URL: z.string().url().default('http://localhost:5002'),
  CATALOG_SERVICE_URL: z.string().url().default('http://localhost:5003'),
  INVENTORY_SERVICE_URL: z.string().url().default('http://localhost:5004'),
  CART_SERVICE_URL: z.string().url().default('http://localhost:5005'),
  ORDER_SERVICE_URL: z.string().url().default('http://localhost:5006'),
  PAYMENT_SERVICE_URL: z.string().url().default('http://localhost:5007'),
  DELIVERY_SERVICE_URL: z.string().url().default('http://localhost:5008'),
  NOTIFICATION_SERVICE_URL: z.string().url().default('http://localhost:5009'),
  SUPPORT_SERVICE_URL: z.string().url().default('http://localhost:5010'),
  STORE_SERVICE_URL: z.string().url().default('http://localhost:5011'),
  JWT_ISSUER: z.string().min(1).default('zippit-auth'),
  JWT_AUDIENCE: z.string().min(1).default('zippit-api'),
  JWT_PUBLIC_KEY: z.string().optional(),
  JWT_PUBLIC_KEY_FILE: z.string().optional(),
  JWT_ADDITIONAL_PUBLIC_KEYS_JSON: z.string().default('{}'),
  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003'),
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
  redisUrl?: string;
  upstreamTimeoutMs: number;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  authRateLimitMax: number;
  upstreams: Record<string, string>;
  jwtIssuer: string;
  jwtAudience: string;
  jwtPublicKey: string;
  jwtAdditionalPublicKeys: Record<string, string>;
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
    redisUrl: d.REDIS_URL || undefined,
    upstreamTimeoutMs: d.UPSTREAM_TIMEOUT_MS,
    rateLimitWindowMs: d.RATE_LIMIT_WINDOW_MS,
    rateLimitMax: d.RATE_LIMIT_MAX,
    authRateLimitMax: d.AUTH_RATE_LIMIT_MAX,
    upstreams: {
      auth: d.AUTH_SERVICE_URL,
      users: d.USER_SERVICE_URL,
      catalog: d.CATALOG_SERVICE_URL,
      inventory: d.INVENTORY_SERVICE_URL,
      cart: d.CART_SERVICE_URL,
      orders: d.ORDER_SERVICE_URL,
      payments: d.PAYMENT_SERVICE_URL,
      delivery: d.DELIVERY_SERVICE_URL,
      notifications: d.NOTIFICATION_SERVICE_URL,
      support: d.SUPPORT_SERVICE_URL,
      stores: d.STORE_SERVICE_URL,
    },
    jwtIssuer: d.JWT_ISSUER,
    jwtAudience: d.JWT_AUDIENCE,
    jwtPublicKey,
    jwtAdditionalPublicKeys: z.record(z.string(), z.string()).parse(JSON.parse(d.JWT_ADDITIONAL_PUBLIC_KEYS_JSON)),
    corsAllowedOrigins: d.CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    trustProxyHops: d.TRUST_PROXY_HOPS,
    otelEnabled: d.OTEL_ENABLED,
    otelExporterEndpoint: d.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelSamplingRatio: d.OTEL_SAMPLING_RATIO,
  };
}
