import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError, requireInternalCaller, requireUserAuth, type AuthVerifier } from '../lib/infra.js';
import type { NotificationService } from '../services/notification.service.js';

const sendInternalSchema = z.object({
  userId: z.string().uuid(),
  recipientRole: z.string().min(2).max(40),
  channel: z.enum(['IN_APP', 'EMAIL_SIM', 'SMS_SIM', 'PUSH_SIM']).default('IN_APP'),
  eventType: z.string().min(2).max(80),
  title: z.string().min(1).max(140),
  body: z.string().min(1).max(500),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

function asyncHandler(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };
}

export function createNotificationRouter(service: NotificationService, verifier: AuthVerifier, serviceName: string) {
  const router = Router();
  const userAuth = requireUserAuth(verifier);

  router.get(
    '/',
    userAuth,
    asyncHandler(async (req, res) => {
      const unreadOnly = req.query.unreadOnly === 'true';
      const notifications = await service.listUserNotifications(req.auth!.sub, unreadOnly);
      res.json({ notifications });
    }),
  );

  router.patch(
    '/:id/read',
    userAuth,
    asyncHandler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const notification = await service.markRead(req.auth!.sub, id);
      res.json({ notification });
    }),
  );

  router.post(
    '/read-all',
    userAuth,
    asyncHandler(async (req, res) => {
      const result = await service.markAllRead(req.auth!.sub);
      res.json(result);
    }),
  );

  router.post(
    '/internal/send',
    requireInternalCaller(verifier, serviceName, ['order-service', 'delivery-service', 'support-service', 'auth-service', 'store-service']),
    asyncHandler(async (req, res) => {
      const parsed = sendInternalSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid internal notification payload', parsed.error.issues);
      const notification = await service.dispatchDraft(parsed.data);
      res.status(201).json({ notification });
    }),
  );

  return router;
}
