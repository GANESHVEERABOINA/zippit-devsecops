import { Router, type Request, type Response } from 'express';
import type { ServiceMetrics } from '../lib/metrics.js';

export function createOpsRouter(
  serviceName: string,
  appVersion: string,
  metrics: ServiceMetrics,
  deps: { checkDatabase: () => Promise<boolean>; checkRabbitMq: () => boolean },
  openApiSpec: Record<string, unknown>,
): Router {
  const router = Router();
  router.get('/health/live', (_req: Request, res: Response) => {
    res.json({ status: 'alive', service: serviceName, version: appVersion, uptimeSeconds: Math.floor(process.uptime()) });
  });
  router.get('/health/ready', async (_req: Request, res: Response) => {
    const dbOk = await Promise.race([
      deps.checkDatabase(),
      new Promise<boolean>((r) => setTimeout(() => r(false), 1500)),
    ]);
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ready' : 'not_ready',
      service: serviceName,
      version: appVersion,
      dependencies: {
        postgresql: { required: true, status: dbOk ? 'up' : 'down' },
        rabbitmq: { required: false, status: deps.checkRabbitMq() ? 'up' : 'down' },
      },
    });
  });
  router.get('/metrics', async (_req: Request, res: Response) => {
    res.setHeader('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });
  router.get('/api/docs.json', (_req: Request, res: Response) => res.json(openApiSpec));
  router.get('/api/docs', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><head><title>Zippit User Service OpenAPI</title></head><body style="font-family:system-ui;padding:2rem;background:#F8F8FA"><h1>Zippit User Service API</h1><p><a href="/api/docs.json">Download OpenAPI JSON</a></p></body></html>`);
  });
  return router;
}
