import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  ValidationError,
  requireInternalCaller,
  requireRoles,
  requireUserAuth,
  type AuthManager,
} from '../lib/infra.js';
import type { OrderService } from '../services/order.service.js';

const rankStoresSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  productQuantities: z.record(z.string().uuid(), z.number().int().min(1).max(50)),
});

const createOrderSchema = z.object({
  storeId: z.string().uuid(),
  deliveryAddressId: z.string().uuid().optional(),
  deliveryLabel: z.string().min(1).max(60),
  deliveryArea: z.string().min(1).max(120),
  deliveryAddressLine: z.string().min(5).max(300),
  deliveryLat: z.number().min(-90).max(90),
  deliveryLng: z.number().min(-180).max(180),
  items: z.array(z.object({ listingId: z.string().uuid(), quantity: z.number().int().min(1).max(50) })).min(1).max(50),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

const payOrderSchema = z.object({
  method: z.enum(['UPI_SIM', 'CARD_SIM', 'COD_SIM']),
  simulateOutcome: z.enum(['SUCCESS', 'FAIL']).default('SUCCESS'),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

const confirmAltSchema = z.object({
  storeId: z.string().uuid(),
  expectedTotalPaise: z.number().int().positive(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

const reasonSchema = z.object({
  reason: z.string().min(3).max(300),
});

const fulfillmentSchema = z.object({
  status: z.enum(['PREPARING', 'READY_FOR_PICKUP']),
});

const statusFilterSchema = z.enum([
  'PENDING_STORE_CONFIRMATION',
  'STORE_ACCEPTED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'CONFIRMED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'AWAITING_DELIVERY_PARTNER',
  'PARTNER_ASSIGNED',
  'PICKED_UP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
]);

function asyncHandler(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };
}

function getIdempotencyKey(req: Request, fallback?: string): string {
  const headerKey = req.header('idempotency-key')?.trim();
  const key = headerKey || fallback?.trim();
  if (!key || key.length < 8 || key.length > 128) {
    throw new ValidationError('Idempotency-Key header (8-128 chars) is required');
  }
  return key;
}

function attachOrderSseStream(
  req: Request,
  res: Response,
  subscribe: (listener: (payload: Record<string, unknown>) => void) => () => void,
) {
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
  const unsubscribe = subscribe((payload) => writeEvent('order_update', payload));
  const heartbeat = setInterval(() => writeEvent('heartbeat', { timestamp: new Date().toISOString() }), 15_000);
  heartbeat.unref();

  const cleanup = () => {
    clearInterval(heartbeat);
    unsubscribe();
    if (!res.writableEnded) res.end();
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
}

export function createOrderRouter(service: OrderService, auth: AuthManager, serviceName: string) {
  const router = Router();
  const userAuth = requireUserAuth(auth);

  // Customer endpoints
  router.get('/stream', userAuth, requireRoles('CUSTOMER'), (req, res) => {
    attachOrderSseStream(req, res, (cb) => service.subscribeCustomer(req.auth!.sub, cb));
  });
  router.post(
    '/eligible-stores',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const parsed = rankStoresSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid store eligibility request', parsed.error.issues);
      const stores = await service.rankEligibleStores(parsed.data.lat, parsed.data.lng, parsed.data.productQuantities, req.correlationId);
      res.json({ stores });
    }),
  );

  router.post(
    '/',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const parsed = createOrderSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid order payload', parsed.error.issues);
      const idempotencyKey = getIdempotencyKey(req, parsed.data.idempotencyKey);
      const result = await service.createOrder(req.auth!.sub, idempotencyKey, parsed.data, req.correlationId);
      res.status(result.idempotentReplay ? 200 : 201).json(result);
    }),
  );

  router.get(
    '/',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const orders = await service.listCustomerOrders(req.auth!.sub);
      res.json({ orders });
    }),
  );

  // Store owner endpoints
  router.get('/store/stream', userAuth, requireRoles('STORE_OWNER'), (req, res) => {
    attachOrderSseStream(req, res, (cb) => service.subscribeStoreOwner(req.auth!.sub, cb));
  });

  router.get(
    '/store',
    userAuth,
    requireRoles('STORE_OWNER'),
    asyncHandler(async (req, res) => {
      const storeId = typeof req.query.storeId === 'string' && req.query.storeId ? z.string().uuid().parse(req.query.storeId) : undefined;
      const status = typeof req.query.status === 'string' && req.query.status ? statusFilterSchema.parse(req.query.status) : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const sort =
        req.query.sort === 'oldest' || req.query.sort === 'highest_total' || req.query.sort === 'newest'
          ? req.query.sort
          : undefined;
      const page = req.query.page ? Number(req.query.page) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const result = await service.listStoreOrdersFiltered(req.auth!.sub, { storeId, status, q, sort, page, limit });
      res.json(result);
    }),
  );

  router.post(
    '/store/:orderId/confirm',
    userAuth,
    requireRoles('STORE_OWNER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const order = await service.storeConfirmOrder(req.auth!.sub, orderId, req.correlationId);
      res.json({ order });
    }),
  );

  router.post(
    '/store/:orderId/reject',
    userAuth,
    requireRoles('STORE_OWNER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const parsed = reasonSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Rejection reason required', parsed.error.issues);
      const result = await service.storeRejectOrder(req.auth!.sub, orderId, parsed.data.reason, req.correlationId);
      res.json(result);
    }),
  );

  router.post(
    '/store/:orderId/fulfillment',
    userAuth,
    requireRoles('STORE_OWNER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const parsed = fulfillmentSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid fulfillment transition', parsed.error.issues);
      const order = await service.storeAdvanceFulfillment(req.auth!.sub, orderId, parsed.data.status, req.correlationId);
      res.json({ order });
    }),
  );

  // Admin endpoints
  router.get('/admin/stream', userAuth, requireRoles('ADMIN'), (req, res) => {
    attachOrderSseStream(req, res, (cb) => service.subscribeAdmin(cb));
  });

  router.get(
    '/admin',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (req, res) => {
      const status = typeof req.query.status === 'string' && req.query.status ? statusFilterSchema.parse(req.query.status) : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const page = req.query.page ? Number(req.query.page) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      res.json(await service.adminListOrdersFiltered({ status, q, page, limit }));
    }),
  );

  // Internal service-to-service endpoint
  router.get(
    '/internal/:orderId',
    requireInternalCaller(auth, serviceName, ['delivery-service', 'support-service', 'payment-service']),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const order = await service.getOrderForInternal(orderId);
      res.json({ order });
    }),
  );

  // Parameterized customer order endpoints
  router.get(
    '/:orderId',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const order = await service.getCustomerOrder(req.auth!.sub, orderId);
      res.json({ order });
    }),
  );

  router.post(
    '/:orderId/pay',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const parsed = payOrderSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid payment request', parsed.error.issues);
      const idempotencyKey = getIdempotencyKey(req, parsed.data.idempotencyKey);
      const order = await service.payOrder(req.auth!.sub, orderId, parsed.data.method, idempotencyKey, parsed.data.simulateOutcome, req.correlationId);
      res.json({ order });
    }),
  );

  router.post(
    '/:orderId/confirm-alternative',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const parsed = confirmAltSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid alternative store confirmation', parsed.error.issues);
      const idempotencyKey = getIdempotencyKey(req, parsed.data.idempotencyKey);
      const result = await service.confirmAlternativeStore(
        req.auth!.sub,
        orderId,
        parsed.data.storeId,
        parsed.data.expectedTotalPaise,
        idempotencyKey,
        req.correlationId,
      );
      res.status(result.idempotentReplay ? 200 : 201).json(result);
    }),
  );

  router.post(
    '/:orderId/cancel',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const parsed = reasonSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Cancellation reason required', parsed.error.issues);
      const order = await service.cancelOrder(req.auth!.sub, orderId, parsed.data.reason, req.correlationId);
      res.json({ order });
    }),
  );

  return router;
}
