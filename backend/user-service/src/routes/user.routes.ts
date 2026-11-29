import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError } from '../lib/errors.js';
import { requireInternalCaller, requireRoles, requireUserAuth, type AuthVerifier } from '../lib/auth.js';
import type { UserService } from '../services/user.service.js';

const updateProfileSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  phone: z.string().regex(/^\+?[0-9]{10,15}$/).optional(),
  preferredPaymentMode: z.enum(['UPI_SIM', 'CARD_SIM', 'COD_SIM']).optional(),
  notifyOrderUpdates: z.boolean().optional(),
  notifyPromotions: z.boolean().optional(),
});

const addressSchema = z.object({
  label: z.string().min(1).max(40),
  recipient: z.string().min(2).max(120),
  phone: z.string().regex(/^\+?[0-9]{10,15}$/),
  line1: z.string().min(4).max(200),
  landmark: z.string().max(120).optional(),
  area: z.string().min(2).max(80),
  city: z.string().min(2).max(60).default('Hyderabad'),
  pincode: z.string().regex(/^[0-9]{6}$/),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  isDefault: z.boolean().default(false),
});

export function createUserRouter(userService: UserService, verifier: AuthVerifier, serviceName: string): Router {
  const router = Router();

  router.get('/me', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await userService.getOrInitProfile(req.auth!.sub, req.auth!.email, req.auth!.role);
      res.json({ profile });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/me', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid profile update', parsed.error.flatten());
      const profile = await userService.updateProfile(req.auth!.sub, req.auth!.email, req.auth!.role, parsed.data);
      res.json({ profile });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me/addresses', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ addresses: await userService.listAddresses(req.auth!.sub) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/me/addresses', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = addressSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid address payload', parsed.error.flatten());
      const address = await userService.createAddress(req.auth!.sub, req.auth!.email, req.auth!.role, parsed.data);
      res.status(201).json({ address });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/me/addresses/:addressId', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = z.string().uuid().safeParse(req.params.addressId);
      if (!idCheck.success) throw new ValidationError('Invalid address ID');
      const parsed = addressSchema.partial().safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid address update', parsed.error.flatten());
      res.json({ address: await userService.updateAddress(req.auth!.sub, idCheck.data, parsed.data) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/me/addresses/:addressId', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = z.string().uuid().safeParse(req.params.addressId);
      if (!idCheck.success) throw new ValidationError('Invalid address ID');
      await userService.deleteAddress(req.auth!.sub, idCheck.data);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/admin/profiles',
    requireUserAuth(verifier),
    requireRoles('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const page = Number(req.query.page ?? 1);
        const limit = Number(req.query.limit ?? 50);
        res.json(await userService.adminListProfiles(page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  // Strict service-to-service endpoint for Order & authorized Delivery assignment verification
  router.get(
    '/internal/:userId/addresses/:addressId',
    requireInternalCaller(verifier, serviceName, ['order-service', 'delivery-service']),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const userId = z.string().uuid().parse(req.params.userId);
        const addressId = z.string().uuid().parse(req.params.addressId);
        res.json({ address: await userService.getAddressForInternalService(userId, addressId) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
