import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError } from '../lib/infra.js';
import { requireInternalCaller, requireRoles, requireUserAuth, type AuthVerifier } from '../lib/auth.js';
import type { StoreService } from '../services/store.service.js';

const coordsSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  includeClosed: z.string().optional().transform((v) => v === 'true'),
});

const registerStoreSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().min(5).max(500),
  storeType: z.string().min(2).max(60),
  addressLine: z.string().min(5).max(200),
  area: z.string().min(2).max(80),
  city: z.string().min(2).max(60).default('Hyderabad'),
  pincode: z.string().regex(/^[0-9]{6}$/),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  openingTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  closingTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  serviceRadiusMeters: z.number().int().min(500).max(15000).optional(),
});

const ownerPatchSchema = z.object({
  isOpen: z.boolean().optional(),
  openingTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  closingTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  addressLine: z.string().min(5).max(200).optional(),
  area: z.string().min(2).max(80).optional(),
  pincode: z.string().regex(/^[0-9]{6}$/).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  serviceRadiusMeters: z.number().int().min(500).max(15000).optional(),
  description: z.string().min(5).max(500).optional(),
});

export function createStoreRouter(storeService: StoreService, verifier: AuthVerifier, serviceName: string): Router {
  const router = Router();

  router.get('/nearby', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = coordsSchema.safeParse(req.query);
      if (!parsed.success) throw new ValidationError('Valid lat and lng coordinates required', parsed.error.flatten());
      const stores = await storeService.findNearbyStores(parsed.data.lat, parsed.data.lng, parsed.data.includeClosed);
      res.json({ stores });
    } catch (err) {
      next(err);
    }
  });

  router.get('/public', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ stores: await storeService.listStores('APPROVED') });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/mine',
    requireUserAuth(verifier),
    requireRoles('STORE_OWNER'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        res.json({ stores: await storeService.listOwnerStores(req.auth!.sub) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requireUserAuth(verifier),
    requireRoles('STORE_OWNER'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = registerStoreSchema.safeParse(req.body);
        if (!parsed.success) throw new ValidationError('Invalid store registration payload', parsed.error.flatten());
        const store = await storeService.registerStore(req.auth!.sub, parsed.data, req.correlationId);
        res.status(201).json({ store });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/:storeId',
    requireUserAuth(verifier),
    requireRoles('STORE_OWNER'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const storeId = z.string().uuid().parse(req.params.storeId);
        const parsed = ownerPatchSchema.safeParse(req.body);
        if (!parsed.success) throw new ValidationError('Invalid store update', parsed.error.flatten());
        const updated = await storeService.updateOwnerStore(req.auth!.sub, storeId, parsed.data);
        res.json({ store: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/all',
    requireUserAuth(verifier),
    requireRoles('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
        const allowed = new Set(['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SUSPENDED']);
        const status = statusParam && allowed.has(statusParam) ? (statusParam as 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'SUSPENDED') : undefined;
        res.json({ stores: await storeService.listStores(status) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/admin/:storeId/decision',
    requireUserAuth(verifier),
    requireRoles('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const storeId = z.string().uuid().parse(req.params.storeId);
        const body = z.object({
          decision: z.enum(['APPROVED', 'REJECTED', 'SUSPENDED']),
          reason: z.string().max(300).optional(),
        }).parse(req.body);
        const store = await storeService.adminUpdateApproval(storeId, body.decision, req.auth!.sub, req.correlationId, body.reason);
        res.json({ store });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/:storeId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = z.string().uuid().parse(req.params.storeId);
      res.json({ store: await storeService.getPublicStore(storeId) });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/internal/:storeId/serviceability',
    requireInternalCaller(verifier, serviceName, ['order-service', 'cart-service', 'delivery-service', 'catalog-service']),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const storeId = z.string().uuid().parse(req.params.storeId);
        const { lat, lng } = coordsSchema.parse(req.query);
        res.json(await storeService.checkServiceability(storeId, lat, lng));
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/internal/owner/:ownerUserId/verify/:storeId',
    requireInternalCaller(verifier, serviceName, ['catalog-service', 'inventory-service', 'order-service', 'payment-service']),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ownerUserId = z.string().uuid().parse(req.params.ownerUserId);
        const storeId = z.string().uuid().parse(req.params.storeId);
        const store = await storeService.getOwnerStore(ownerUserId, storeId);
        res.json({ store, authorized: true });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
