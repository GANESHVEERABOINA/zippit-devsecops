import { Router, type Request, type Response } from 'express';
import type { ServiceMetrics } from '../lib/metrics.js';

export interface ReadinessDeps {
  checkDatabase: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
  checkRabbitMq: () => boolean;
}

export function createOpsRouter(
  serviceName: string,
  appVersion: string,
  metrics: ServiceMetrics,
  deps: ReadinessDeps,
  openApiSpec: Record<string, unknown>,
): Router {
  const router = Router();

  router.get('/health/live', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'alive',
      service: serviceName,
      version: appVersion,
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  router.get('/health/ready', async (_req: Request, res: Response) => {
    const dbOk = await Promise.race([
      deps.checkDatabase(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500)),
    ]);
    const redisOk = await deps.checkRedis();
    const rabbitOk = deps.checkRabbitMq();

    const status = dbOk ? 'ready' : 'not_ready';
    res.status(dbOk ? 200 : 503).json({
      status,
      service: serviceName,
      version: appVersion,
      dependencies: {
        postgresql: { required: true, status: dbOk ? 'up' : 'down' },
        redis: { required: false, degradedFallback: true, status: redisOk ? 'up' : 'down' },
        rabbitmq: { required: false, outboxBuffered: true, status: rabbitOk ? 'up' : 'down' },
      },
    });
  });

  router.get('/metrics', async (_req: Request, res: Response) => {
    res.setHeader('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  router.get('/api/docs.json', (_req: Request, res: Response) => {
    res.json(openApiSpec);
  });

  router.get('/api/docs', (_req: Request, res: Response) => {
    const title = String((openApiSpec.info as { title?: string } | undefined)?.title ?? serviceName);
    const paths = Object.entries((openApiSpec.paths as Record<string, Record<string, { summary?: string }>>) ?? {});
    const rows = paths
      .flatMap(([path, methods]) =>
        Object.entries(methods).map(
          ([method, meta]) =>
            `<tr><td><code>${method.toUpperCase()}</code></td><td><code>${path}</code></td><td>${meta.summary ?? ''}</td></tr>`,
        ),
      )
      .join('');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title} — OpenAPI</title>
<style>body{font-family:system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#171717;background:#F8F8FA}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #E5E7EB}th,td{padding:.75rem;border-bottom:1px solid #E5E7EB;text-align:left}th{background:#6325DB;color:#fff}a{color:#6325DB}</style>
</head>
<body>
<h1>${title}</h1>
<p>OpenAPI 3.0.3 JSON specification: <a href="/api/docs.json">/api/docs.json</a></p>
<table><thead><tr><th>Method</th><th>Path</th><th>Summary</th></tr></thead><tbody>${rows}</tbody></table>
</body>
</html>`);
  });

  return router;
}
