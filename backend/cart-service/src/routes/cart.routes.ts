import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireInternalCaller, requireUserAuth, ValidationError, type AuthVerifier } from '../lib/infra.js';
import type { CartService } from '../services/cart.service.js';

export function createCartRouter(cartService: CartService, verifier: AuthVerifier, serviceName: string): Router {
  const router = Router();

  router.get('/', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try { res.json({ cart: await cartService.getCart(req.auth!.sub) }); } catch (err) { next(err); }
  });

  router.post('/items', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z.object({
        listingId: z.string().uuid(),
        quantity: z.number().int().min(1).max(50).default(1),
        replaceStore: z.boolean().default(false),
      }).safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid cart item', parsed.error.flatten());
      res.status(200).json({ cart: await cartService.addItem(req.auth!.sub, parsed.data.listingId, parsed.data.quantity, parsed.data.replaceStore) });
    } catch (err) { next(err); }
  });

  router.patch('/items/:listingId', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const listingId = z.string().uuid().parse(req.params.listingId);
      const { quantity } = z.object({ quantity: z.number().int().min(0).max(50) }).parse(req.body);
      res.json({ cart: await cartService.updateItemQty(req.auth!.sub, listingId, quantity) });
    } catch (err) { next(err); }
  });

  router.delete('/', requireUserAuth(verifier), async (req: Request, res: Response, next: NextFunction) => {
    try {
      await cartService.clearCart(req.auth!.sub);
      res.status(204).send();
    } catch (err) { next(err); }
  });

  router.get('/internal/:customerId', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = z.string().uuid().parse(req.params.customerId);
      res.json({ cart: await cartService.getCart(customerId) });
    } catch (err) { next(err); }
  });

  router.delete('/internal/:customerId', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = z.string().uuid().parse(req.params.customerId);
      await cartService.clearCart(customerId);
      res.status(204).send();
    } catch (err) { next(err); }
  });

  return router;
}
