import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError } from '../lib/infra.js';
import { requireInternalCaller, requireRoles, requireUserAuth, type AuthVerifier } from '../lib/infra.js';
import type { CatalogService } from '../services/catalog.service.js';

export function createCatalogRouter(catalogService: CatalogService, verifier: AuthVerifier, serviceName: string): Router {
  const router = Router();

  router.get('/categories', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const includeInactive = req.query.includeInactive === 'true';
      res.json({ categories: await catalogService.listCategories(includeInactive) });
    } catch (err) { next(err); }
  });

  router.post('/admin/categories', requireUserAuth(verifier), requireRoles('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z.object({
        name: z.string().min(2).max(80),
        slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
        description: z.string().min(2).max(250),
        imageUrl: z.string().min(1).max(300),
        sortOrder: z.number().int().min(0).max(999).optional(),
      }).safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid category', parsed.error.flatten());
      res.status(201).json({ category: await catalogService.createCategory(parsed.data) });
    } catch (err) { next(err); }
  });

  router.patch('/admin/categories/:id', requireUserAuth(verifier), requireRoles('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const body = z.object({ name: z.string().min(2).max(80).optional(), description: z.string().min(2).max(250).optional(), imageUrl: z.string().optional(), sortOrder: z.number().int().optional(), isActive: z.boolean().optional() }).parse(req.body);
      res.json({ category: await catalogService.updateCategory(id, body) });
    } catch (err) { next(err); }
  });

  router.get('/listings', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeIdsRaw = typeof req.query.storeIds === 'string' ? req.query.storeIds.split(',').filter(Boolean) : undefined;
      const result = await catalogService.searchListings({
        categorySlug: typeof req.query.category === 'string' ? req.query.category : undefined,
        storeId: typeof req.query.storeId === 'string' ? req.query.storeId : undefined,
        storeIds: storeIdsRaw,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        minPricePaise: req.query.minPricePaise ? Number(req.query.minPricePaise) : undefined,
        maxPricePaise: req.query.maxPricePaise ? Number(req.query.maxPricePaise) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 24,
      });
      res.json(result);
    } catch (err) { next(err); }
  });

  router.get('/listings/:listingId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const listingId = z.string().uuid().parse(req.params.listingId);
      res.json(await catalogService.getListingDetails(listingId));
    } catch (err) { next(err); }
  });

  router.get('/owner/listings', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = typeof req.query.storeId === 'string' ? z.string().uuid().parse(req.query.storeId) : undefined;
      res.json({ listings: await catalogService.listOwnerListings(req.auth!.sub, storeId) });
    } catch (err) { next(err); }
  });

  router.post('/owner/listings', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({
        storeId: z.string().uuid(),
        storeName: z.string().min(2).max(120),
        productId: z.string().uuid().optional(),
        categoryId: z.string().uuid().optional(),
        sku: z.string().optional(),
        name: z.string().min(2).max(150).optional(),
        brand: z.string().max(80).optional(),
        description: z.string().max(500).optional(),
        unitLabel: z.string().max(40).optional(),
        imageUrl: z.string().max(300).optional(),
        isPerishable: z.boolean().optional(),
        pricePaise: z.number().int().min(100).max(50_000_000),
        mrpPaise: z.number().int().min(100).max(50_000_000),
        isListed: z.boolean().optional(),
      }).parse(req.body);
      res.status(201).json({ listing: await catalogService.upsertStoreListing(req.auth!.sub, body, req.correlationId) });
    } catch (err) { next(err); }
  });

  router.patch('/owner/listings/:listingId', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const listingId = z.string().uuid().parse(req.params.listingId);
      const body = z.object({
        pricePaise: z.number().int().min(100).max(50_000_000).optional(),
        mrpPaise: z.number().int().min(100).max(50_000_000).optional(),
        isListed: z.boolean().optional(),
      }).parse(req.body);
      res.json({ listing: await catalogService.updateOwnerListing(req.auth!.sub, listingId, body, req.correlationId) });
    } catch (err) { next(err); }
  });

  router.post('/internal/quote', requireInternalCaller(verifier, serviceName, ['order-service', 'cart-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({
        storeId: z.string().uuid(),
        items: z.array(z.object({ listingId: z.string().uuid(), quantity: z.number().int().min(1).max(100) })).min(1),
      }).parse(req.body);
      res.json(await catalogService.quoteItems(body.storeId, body.items));
    } catch (err) { next(err); }
  });

  router.post('/internal/alternatives', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({
        productIds: z.array(z.string().uuid()).min(1),
        quantities: z.record(z.string(), z.number().int().min(1)),
        excludeStoreId: z.string().uuid(),
        candidateStoreIds: z.array(z.string().uuid()),
      }).parse(req.body);
      res.json({ alternatives: await catalogService.findAlternativeStoreQuotes(body.productIds, body.quantities, body.excludeStoreId, body.candidateStoreIds) });
    } catch (err) { next(err); }
  });

  return router;
}
