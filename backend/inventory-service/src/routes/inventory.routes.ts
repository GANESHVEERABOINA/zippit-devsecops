import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireInternalCaller, requireRoles, requireUserAuth, ValidationError, type AuthVerifier } from '../lib/infra.js';
import type { InventoryService } from '../services/inventory.service.js';

export function createInventoryRouter(inventoryService: InventoryService, verifier: AuthVerifier, serviceName: string): Router {
  const router = Router();

  router.get('/availability', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const raw = typeof req.query.listingIds === 'string' ? req.query.listingIds.split(',').filter(Boolean) : [];
      const listingIds = z.array(z.string().uuid()).max(100).parse(raw);
      res.json({ items: await inventoryService.getPublicAvailability(listingIds) });
    } catch (err) { next(err); }
  });

  router.get('/owner/items', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = typeof req.query.storeId === 'string' ? z.string().uuid().parse(req.query.storeId) : undefined;
      res.json({ items: await inventoryService.listStoreInventory(req.auth!.sub, storeId) });
    } catch (err) { next(err); }
  });

  router.get('/owner/stores/:storeId/adjustments', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = z.string().uuid().parse(req.params.storeId);
      res.json({ adjustments: await inventoryService.listAdjustments(req.auth!.sub, storeId) });
    } catch (err) { next(err); }
  });

  router.post('/owner/items/:listingId/adjust', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const listingId = z.string().uuid().parse(req.params.listingId);
      const parsed = z.object({
        type: z.enum(['RESTOCK', 'OFFLINE_SALE', 'PHYSICAL_RECONCILIATION', 'DAMAGE_WRITE_OFF', 'ORDER_DISCREPANCY']),
        quantityDelta: z.number().int().min(-10000).max(10000),
        newPhysicalOnHand: z.number().int().min(0).max(100000).optional(),
        reason: z.string().min(2).max(250),
      }).safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid adjustment payload', parsed.error.flatten());
      res.json(await inventoryService.adjustStock(req.auth!.sub, listingId, parsed.data, req.correlationId));
    } catch (err) { next(err); }
  });

  router.post('/owner/items/init', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({
        storeId: z.string().uuid(),
        listingId: z.string().uuid(),
        productId: z.string().uuid(),
        onHandQty: z.number().int().min(0).max(100000),
        lowStockThreshold: z.number().int().min(1).max(1000).optional(),
      }).parse(req.body);
      res.status(201).json({ item: await inventoryService.initializeListingStock({ ...body, ownerUserId: req.auth!.sub }) });
    } catch (err) { next(err); }
  });

  router.post('/internal/reserve', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({
        orderId: z.string().uuid(),
        storeId: z.string().uuid(),
        ttlSeconds: z.number().int().min(30).max(600).optional(),
        items: z.array(z.object({ listingId: z.string().uuid(), quantity: z.number().int().min(1).max(100) })).min(1),
      }).parse(req.body);
      res.status(201).json(await inventoryService.reserveForOrder(body, req.correlationId));
    } catch (err) { next(err); }
  });

  router.post('/internal/commit', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({ orderId: z.string().uuid() }).parse(req.body);
      res.json(await inventoryService.commitReservation(body.orderId, req.correlationId));
    } catch (err) { next(err); }
  });

  router.post('/internal/release', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({ orderId: z.string().uuid(), reason: z.string().min(2).max(150) }).parse(req.body);
      res.json(await inventoryService.releaseReservation(body.orderId, body.reason, req.correlationId));
    } catch (err) { next(err); }
  });

  router.post('/internal/availability-batch', requireInternalCaller(verifier, serviceName, ['order-service', 'cart-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({ listingIds: z.array(z.string().uuid()).max(100) }).parse(req.body);
      res.json({ items: await inventoryService.getPublicAvailability(body.listingIds) });
    } catch (err) { next(err); }
  });

  return router;
}
