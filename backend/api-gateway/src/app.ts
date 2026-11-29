import express, { type Request, type Response, type NextFunction } from 'express';
import { Readable } from 'node:stream';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { AppConfig } from './config/env.js';
import {
  AppError,
  ForbiddenError,
  UnauthorizedError,
  requestContextMiddleware,
  type AuthVerifier,
  type ServiceMetrics,
} from './lib/infra.js';
import { rateLimitMiddleware, type RateLimiterStore } from './lib/rateLimit.js';

const STRIPPED_HEADER_PREFIXES = ['x-user-', 'x-service-', 'x-internal-', 'x-forwarded-user', 'x-caller-'];
const PUBLIC_AUTH_ROUTES = new Set([
  '/api/v1/auth/register',
  '/api/v1/auth/login',
  '/api/v1/auth/mfa/verify',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/.well-known/jwks.json',
]);

function isPublicRoute(method: string, path: string): boolean {
  if (PUBLIC_AUTH_ROUTES.has(path)) return true;
  if (method === 'GET') {
    if (path === '/api/v1/catalog/categories') return true;
    if (path.startsWith('/api/v1/catalog/listings')) return true;
    if (path === '/api/v1/inventory/availability') return true;
    if (path === '/api/v1/payments/policy') return true;
    if (path === '/api/v1/stores/nearby' || path === '/api/v1/stores/public') return true;
    if (/^\/api\/v1\/stores\/[0-9a-f-]{36}$/i.test(path)) return true;
    if (/^\/api\/v1\/support\/feedback\/store\/[0-9a-f-]{36}$/i.test(path)) return true;
  }
  return false;
}

export function sanitizeOutboundHeaders(req: Request): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(req.headers)) {
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'connection' || lower === 'content-length') continue;
    if (STRIPPED_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))) continue;
    if (typeof val === 'string') clean[lower] = val;
    else if (Array.isArray(val)) clean[lower] = val.join(', ');
  }
  clean['x-request-id'] = req.requestId;
  clean['x-correlation-id'] = req.correlationId;
  clean['x-forwarded-for'] = req.ip || req.socket.remoteAddress || '';
  return clean;
}

export type ProxyFetcher = typeof fetch;

export function createApp(deps: {
  config: AppConfig;
  logger: Logger;
  metrics: ServiceMetrics;
  verifier: AuthVerifier;
  rateLimiter: RateLimiterStore;
  fetcher?: ProxyFetcher;
}) {
  const { config, logger, metrics, verifier, rateLimiter, fetcher = fetch } = deps;
  const app = express();
  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: (o, cb) => (!o || config.corsAllowedOrigins.includes(o) ? cb(null, true) : cb(new AppError(403, 'CORS_BLOCKED', 'Origin blocked'))),
      credentials: true,
    }),
  );
  app.use(express.raw({ type: '*/*', limit: '256kb' }));
  app.use(requestContextMiddleware);
  app.use(
    pinoHttp({
      logger,
      genReqId: (r) => (r as Request).requestId,
      customProps: (r) => ({ correlationId: (r as Request).correlationId }),
    }),
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    metrics.activeRequests.inc();
    res.on('finish', () => {
      metrics.activeRequests.dec();
      const labels = { method: req.method, route: req.path, status: String(res.statusCode) };
      metrics.httpRequestsTotal.inc(labels);
      metrics.httpRequestDurationSeconds.observe(labels, Number(process.hrtime.bigint() - start) / 1e9);
      if (res.statusCode >= 400) metrics.httpErrorsTotal.inc(labels);
    });
    next();
  });

  app.get('/health/live', (_req, res) =>
    res.json({ status: 'alive', service: config.serviceName, version: config.appVersion, uptimeSeconds: Math.floor(process.uptime()) }),
  );

  app.get('/health/ready', async (_req, res) => {
    const upstreamChecks = await Promise.all(
      Object.entries(config.upstreams).map(async ([name, url]) => {
        try {
          const r = await fetcher(`${url}/health/live`, { signal: AbortSignal.timeout(1200) });
          return [name, r.ok ? 'up' : 'degraded'] as const;
        } catch {
          return [name, 'down'] as const;
        }
      }),
    );
    res.json({
      status: 'ready',
      service: config.serviceName,
      version: config.appVersion,
      dependencies: {
        redis: { required: false, status: rateLimiter.isRedisUp() ? 'up' : 'memory_fallback' },
        upstreams: Object.fromEntries(upstreamChecks),
      },
    });
  });

  app.get('/metrics', async (_req, res) => {
    res.setHeader('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  app.get('/api/docs.json', (_req, res) =>
    res.json({
      openapi: '3.0.3',
      info: { title: 'Zippit API Gateway', version: config.appVersion },
      paths: Object.fromEntries(
        Object.keys(config.upstreams).map((domain) => [`/api/v1/${domain}/{proxy+}`, { get: { summary: `Proxies to ${domain}-service` } }]),
      ),
    }),
  );
  app.get('/api/docs', (_req, res) =>
    res.type('html').send('<!doctype html><html><body><h1>Zippit API Gateway</h1><a href="/api/docs.json">OpenAPI JSON</a></body></html>'),
  );

  // Stricter rate limit on auth routes
  app.use(
    '/api/v1/auth',
    rateLimitMiddleware(rateLimiter, { scope: 'auth', windowMs: config.rateLimitWindowMs, max: config.authRateLimitMax }),
  );

  // Block ALL external access to internal service-to-service endpoints BEFORE proxying
  app.use('/api/v1/:domain', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.path.startsWith('/internal') || req.originalUrl.includes('/internal/')) {
        throw new ForbiddenError('Internal endpoints cannot be accessed via the public gateway');
      }

      const domain = String(req.params.domain);
      const targetBase = config.upstreams[domain];
      if (!targetBase) {
        res.status(404).json({ error: { code: 'UNKNOWN_SERVICE', message: `No route for /api/v1/${domain}`, correlationId: req.correlationId } });
        return;
      }

      const fullPath = req.originalUrl.split('?')[0];
      if (!isPublicRoute(req.method, fullPath)) {
        const authHeader = req.header('authorization');
        if (!authHeader?.startsWith('Bearer ')) throw new UnauthorizedError('Bearer token required');
        const claims = await verifier.verifyUserToken(authHeader.slice(7).trim()).catch(() => {
          throw new UnauthorizedError('Invalid or expired access token');
        });
        if (claims.status === 'SUSPENDED') throw new ForbiddenError('Account suspended');
        if (claims.role === 'ADMIN' && !claims.mfaVerified) throw new ForbiddenError('Admin MFA verification required');
        req.auth = claims;
      }

      await rateLimitMiddleware(rateLimiter, { scope: 'api', windowMs: config.rateLimitWindowMs, max: config.rateLimitMax })(req, res, async () => {
        try {
          const outboundHeaders = sanitizeOutboundHeaders(req);
          const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && Buffer.isBuffer(req.body) && req.body.length > 0;
          const upstreamUrl = `${targetBase}${req.originalUrl}`;
          const isSseRequest =
            req.path.endsWith('/stream') ||
            (typeof req.headers.accept === 'string' && req.headers.accept.includes('text/event-stream'));

          const ac = new AbortController();
          const handshakeTimeout = setTimeout(() => ac.abort(new Error('Upstream handshake timeout')), config.upstreamTimeoutMs);
          handshakeTimeout.unref?.();
          const onClientClose = () => {
            clearTimeout(handshakeTimeout);
            ac.abort();
          };
          req.on('close', onClientClose);

          const upstreamRes = await fetcher(upstreamUrl, {
            method: req.method,
            headers: outboundHeaders,
            ...(hasBody ? { body: new Uint8Array(req.body as Buffer) } : {}),
            signal: ac.signal,
          });
          clearTimeout(handshakeTimeout);
          if (!isSseRequest) {
            const bodyTimeout = setTimeout(() => ac.abort(new Error('Upstream body timeout')), config.upstreamTimeoutMs);
            bodyTimeout.unref?.();
            res.on('close', () => clearTimeout(bodyTimeout));
          }

          metrics.upstreamRequestsTotal.inc({ upstream: domain, status: String(upstreamRes.status) });
          res.status(upstreamRes.status);

          upstreamRes.headers.forEach((value, key) => {
            const lower = key.toLowerCase();
            if (lower === 'set-cookie' || lower === 'transfer-encoding' || lower === 'connection') return;
            res.setHeader(key, value);
          });
          if (typeof upstreamRes.headers.getSetCookie === 'function') {
            const cookies = upstreamRes.headers.getSetCookie();
            if (cookies.length > 0) res.setHeader('set-cookie', cookies);
          }

          const contentType = upstreamRes.headers.get('content-type') ?? '';
          if ((isSseRequest || contentType.includes('text/event-stream')) && upstreamRes.body) {
            res.setHeader('cache-control', 'no-cache, no-transform');
            res.setHeader('x-accel-buffering', 'no');
            res.flushHeaders?.();
            const stream = Readable.fromWeb(upstreamRes.body as unknown as import('node:stream/web').ReadableStream);
            stream.on('data', (chunk) => {
              if (!res.writableEnded && !res.destroyed) res.write(chunk);
            });
            stream.on('end', () => {
              req.off('close', onClientClose);
              if (!res.writableEnded) res.end();
            });
            stream.on('error', () => {
              req.off('close', onClientClose);
              if (!res.writableEnded) res.end();
            });
            return;
          }

          req.off('close', onClientClose);
          const buf = Buffer.from(await upstreamRes.arrayBuffer());
          res.send(buf);
        } catch (err) {
          logger.warn({ domain, err: (err as Error).message, correlationId: req.correlationId }, 'Upstream proxy call failed');
          metrics.upstreamRequestsTotal.inc({ upstream: domain, status: '502' });
          res.status(502).json({
            error: {
              code: 'UPSTREAM_UNAVAILABLE',
              message: 'Requested service is temporarily unavailable',
              correlationId: req.correlationId,
            },
          });
        }
      });
    } catch (err) {
      next(err);
    }
  });

  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message, correlationId: req.correlationId } });
      return;
    }
    logger.error({ err, correlationId: req.correlationId }, 'Unhandled gateway error');
    res.status(500).json({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'Unexpected error', correlationId: req.correlationId } });
  });

  return { app };
}
