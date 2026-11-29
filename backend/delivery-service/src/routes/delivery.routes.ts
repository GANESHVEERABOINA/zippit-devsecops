import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  AppError,
  ValidationError,
  requireInternalCaller,
  requireRoles,
  requireUserAuth,
  type AuthVerifier,
} from '../lib/infra.js';
import type { DeliveryService } from '../services/delivery.service.js';

const registerPartnerSchema = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().regex(/^\+91[6-9]\d{9}$/),
  vehicleType: z.enum(['TWO_WHEELER', 'EV_SCOOTER', 'BICYCLE']),
  vehicleNumber: z.string().min(4).max(20),
  currentArea: z.string().min(2).max(80),
  currentLat: z.number().min(-90).max(90),
  currentLng: z.number().min(-180).max(180),
});

const availabilitySchema = z.object({
  status: z.enum(['OFFLINE', 'ONLINE_AVAILABLE']),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  area: z.string().min(2).max(80).optional(),
});

const heartbeatSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  assignmentId: z.string().uuid().optional(),
  source: z.enum(['GPS', 'SIMULATOR']).optional().default('GPS'),
});

const statusAdvanceSchema = z.object({
  status: z.enum(['PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED']),
});

const adminReviewSchema = z.object({
  approvalStatus: z.enum(['APPROVED', 'REJECTED', 'SUSPENDED']),
});

const dispatchSchema = z.object({
  orderId: z.string().uuid(),
  orderNumber: z.string().min(3).max(40),
  storeId: z.string().uuid(),
  storeName: z.string().min(1).max(120),
  pickupLat: z.number().min(-90).max(90),
  pickupLng: z.number().min(-180).max(180),
  customerId: z.string().uuid(),
  deliveryLabel: z.string().min(1).max(60),
  deliveryArea: z.string().min(1).max(120),
  deliveryAddressLine: z.string().min(1).max(300),
  deliveryLat: z.number().min(-90).max(90),
  deliveryLng: z.number().min(-180).max(180),
});

function asyncHandler(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };
}

export function createDeliveryRouter(
  service: DeliveryService,
  verifier: AuthVerifier,
  serviceName: string,
  allowDevGpsSimulation = false,
) {
  const router = Router();
  const userAuth = requireUserAuth(verifier);

  // Partner routes
  router.get(
    '/partner/me',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const partner = await service.getOrCreatePartnerProfile(req.auth!.sub);
      res.json({ partner });
    }),
  );

  router.post(
    '/partner/profile',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const parsed = registerPartnerSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid partner registration payload', parsed.error.issues);
      const partner = await service.registerPartnerProfile(req.auth!.sub, parsed.data);
      res.status(201).json({ partner });
    }),
  );

  router.put(
    '/partner/availability',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const parsed = availabilitySchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid availability payload', parsed.error.issues);
      const loc =
        parsed.data.lat !== undefined && parsed.data.lng !== undefined
          ? { lat: parsed.data.lat, lng: parsed.data.lng, area: parsed.data.area }
          : undefined;
      const partner = await service.setAvailability(req.auth!.sub, parsed.data.status, loc);
      res.json({ partner });
    }),
  );

  router.post(
    '/partner/location',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const parsed = heartbeatSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid heartbeat payload', parsed.error.issues);
      if (parsed.data.source === 'SIMULATOR' && !allowDevGpsSimulation) {
        throw new AppError(403, 'SIMULATOR_DISABLED', 'GPS movement simulation is disabled in this environment');
      }
      const result = await service.recordHeartbeat(req.auth!.sub, parsed.data.lat, parsed.data.lng, parsed.data.assignmentId);
      res.json(result);
    }),
  );

  router.get('/partner/stream', userAuth, requireRoles('DELIVERY_PARTNER'), (req: Request, res: Response) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('connected', { status: 'connected', timestamp: new Date().toISOString() });
    const unsubscribe = service.subscribePartner(req.auth!.sub, (payload) => {
      writeEvent('assignment_update', payload);
    });
    const heartbeat = setInterval(() => {
      writeEvent('heartbeat', { timestamp: new Date().toISOString() });
    }, 15_000);
    heartbeat.unref();

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) res.end();
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  router.get(
    '/partner/assignments',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const assignments = await service.listPartnerAssignments(req.auth!.sub);
      res.json({ assignments });
    }),
  );

  router.post(
    '/partner/assignments/:assignmentId/accept',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.assignmentId);
      const assignment = await service.acceptOffer(req.auth!.sub, id, req.correlationId);
      res.json({ assignment });
    }),
  );

  router.post(
    '/partner/assignments/:assignmentId/decline',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.assignmentId);
      const result = await service.declineOffer(req.auth!.sub, id, req.correlationId);
      res.json(result);
    }),
  );

  router.post(
    '/partner/assignments/:assignmentId/status',
    userAuth,
    requireRoles('DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const id = z.string().uuid().parse(req.params.assignmentId);
      const parsed = statusAdvanceSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid delivery status transition', parsed.error.issues);
      const assignment = await service.advanceStatus(req.auth!.sub, id, parsed.data.status, req.correlationId);
      res.json({ assignment });
    }),
  );

  // Customer live order tracking
  router.get(
    '/orders/:orderId/tracking',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const tracking = await service.getCustomerOrderTracking(req.auth!.sub, orderId);
      res.json({ tracking });
    }),
  );

  // Admin routes
  router.get(
    '/admin/partners',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (req, res) => {
      const status = req.query.status ? z.enum(['PENDING_APPROVAL', 'APPROVED', 'SUSPENDED', 'REJECTED']).parse(String(req.query.status)) : undefined;
      const partners = await service.adminListPartners(status);
      res.json({ partners });
    }),
  );

  router.patch(
    '/admin/partners/:partnerId/review',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (req, res) => {
      const partnerId = z.string().uuid().parse(req.params.partnerId);
      const parsed = adminReviewSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid partner review status', parsed.error.issues);
      const partner = await service.adminReviewPartner(req.auth!.sub, partnerId, parsed.data.approvalStatus, req.correlationId);
      res.json({ partner });
    }),
  );

  // Internal dispatch endpoint
  router.post(
    '/internal/dispatch',
    requireInternalCaller(verifier, serviceName, ['order-service']),
    asyncHandler(async (req, res) => {
      const parsed = dispatchSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid dispatch payload', parsed.error.issues);
      const assignment = await service.dispatchOrder(parsed.data, req.correlationId);
      res.status(201).json({ assignment });
    }),
  );

  return router;
}
