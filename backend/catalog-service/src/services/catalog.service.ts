import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, type CacheClient, type ServiceMetrics } from '../lib/infra.js';

export class CatalogService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly cache: CacheClient,
    private readonly metrics: ServiceMetrics,
  ) {}

  async listCategories(includeInactive = false) {
    const cacheKey = `categories:${includeInactive ? 'all' : 'active'}`;
    const cached = await this.cache.getJson<unknown[]>(cacheKey);
    if (cached) { this.metrics.cacheHitsTotal.inc({ cache_name: 'categories' }); return cached; }
    this.metrics.cacheMissesTotal.inc({ cache_name: 'categories' });
    const cats = await this.prisma.category.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    await this.cache.setJson(cacheKey, cats, 180);
    return cats;
  }

  async createCategory(input: { name: string; slug: string; description: string; imageUrl: string; sortOrder?: number }) {
    const exists = await this.prisma.category.findUnique({ where: { slug: input.slug } });
    if (exists) throw new ConflictError('Category slug already exists');
    const created = await this.prisma.category.create({
      data: { id: crypto.randomUUID(), ...input, sortOrder: input.sortOrder ?? 99 },
    });
    await this.cache.invalidatePrefix('categories:');
    return created;
  }

  async updateCategory(id: string, data: { name?: string; description?: string; imageUrl?: string; sortOrder?: number; isActive?: boolean }) {
    const existing = await this.prisma.category.findUnique({ where: { id } });
    if (!existing) throw new NotFoundError('Category not found');
    const updated = await this.prisma.category.update({ where: { id }, data });
    await this.cache.invalidatePrefix('categories:');
    return updated;
  }

  async searchListings(params: {
    categorySlug?: string;
    storeId?: string;
    storeIds?: string[];
    q?: string;
    minPricePaise?: number;
    maxPricePaise?: number;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(params.page ?? 1, 1);
    const limit = Math.min(Math.max(params.limit ?? 24, 1), 100);
    const skip = (page - 1) * limit;

    const where = {
      isListed: true,
      isStoreActive: true,
      ...(params.storeId ? { storeId: params.storeId } : {}),
      ...(params.storeIds && params.storeIds.length > 0 ? { storeId: { in: params.storeIds } } : {}),
      ...(params.minPricePaise !== undefined || params.maxPricePaise !== undefined
        ? { pricePaise: { ...(params.minPricePaise !== undefined ? { gte: params.minPricePaise } : {}), ...(params.maxPricePaise !== undefined ? { lte: params.maxPricePaise } : {}) } }
        : {}),
      ...(params.q?.trim()
        ? {
            OR: [
              { storeName: { contains: params.q.trim(), mode: 'insensitive' as const } },
              { product: { name: { contains: params.q.trim(), mode: 'insensitive' as const } } },
              { product: { brand: { contains: params.q.trim(), mode: 'insensitive' as const } } },
              { product: { description: { contains: params.q.trim(), mode: 'insensitive' as const } } },
              { product: { category: { name: { contains: params.q.trim(), mode: 'insensitive' as const } } } },
            ],
          }
        : {}),
      product: {
        isActive: true,
        ...(params.categorySlug ? { category: { slug: params.categorySlug, isActive: true } } : {}),
      },
    };

    const [items, total] = await Promise.all([
      this.prisma.storeListing.findMany({
        where,
        skip,
        take: limit,
        include: { product: { include: { category: true } } },
        orderBy: [{ pricePaise: 'asc' }, { updatedAt: 'desc' }],
      }),
      this.prisma.storeListing.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async getListingDetails(listingId: string) {
    const listing = await this.prisma.storeListing.findUnique({
      where: { id: listingId },
      include: { product: { include: { category: true } } },
    });
    if (!listing) throw new NotFoundError('Listing not found');
    const otherStores = await this.prisma.storeListing.findMany({
      where: { productId: listing.productId, isListed: true, isStoreActive: true, id: { not: listingId } },
      include: { product: { include: { category: true } } },
      orderBy: { pricePaise: 'asc' },
    });
    return { listing, alternatives: otherStores, alternativeStoreListings: otherStores };
  }

  async listOwnerListings(ownerUserId: string, storeId?: string) {
    return this.prisma.storeListing.findMany({
      where: { ownerUserId, ...(storeId ? { storeId } : {}) },
      include: { product: { include: { category: true } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async upsertStoreListing(
    ownerUserId: string,
    input: {
      storeId: string;
      storeName: string;
      productId?: string;
      categoryId?: string;
      sku?: string;
      name?: string;
      brand?: string;
      description?: string;
      unitLabel?: string;
      imageUrl?: string;
      isPerishable?: boolean;
      pricePaise: number;
      mrpPaise: number;
      isListed?: boolean;
    },
    correlationId: string,
  ) {
    let productId = input.productId;
    if (!productId) {
      if (!input.categoryId || !input.name || !input.unitLabel) {
        throw new ConflictError('Provide existing productId or full new canonical product details');
      }
      const newProd = await this.prisma.product.create({
        data: {
          id: crypto.randomUUID(),
          categoryId: input.categoryId,
          sku: input.sku ?? `ZPT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
          name: input.name,
          brand: input.brand ?? input.storeName,
          description: input.description ?? input.name,
          unitLabel: input.unitLabel,
          imageUrl: input.imageUrl ?? '/assets/products/default.png',
          isPerishable: Boolean(input.isPerishable),
        },
      });
      productId = newProd.id;
    }

    const existing = await this.prisma.storeListing.findUnique({
      where: { storeId_productId: { storeId: input.storeId, productId } },
    });
    if (existing && existing.ownerUserId !== ownerUserId) {
      throw new ForbiddenError('Cannot modify another store listing');
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const rec = existing
        ? await tx.storeListing.update({
            where: { id: existing.id },
            data: { pricePaise: input.pricePaise, mrpPaise: input.mrpPaise, isListed: input.isListed ?? existing.isListed },
            include: { product: true },
          })
        : await tx.storeListing.create({
            data: {
              id: crypto.randomUUID(),
              storeId: input.storeId,
              ownerUserId,
              productId: productId!,
              storeName: input.storeName,
              pricePaise: input.pricePaise,
              mrpPaise: input.mrpPaise,
              isListed: input.isListed ?? true,
            },
            include: { product: true },
          });

      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'catalog.product_updated',
          eventVersion: '1.0',
          correlationId,
          payload: {
            storeId: rec.storeId,
            listingId: rec.id,
            productId: rec.productId,
            pricePaise: rec.pricePaise,
            isActive: rec.isListed,
          },
        },
      });
      return rec;
    });
    await this.cache.invalidatePrefix('listings:');
    return saved;
  }

  async updateOwnerListing(ownerUserId: string, listingId: string, data: { pricePaise?: number; mrpPaise?: number; isListed?: boolean }, correlationId: string) {
    const existing = await this.prisma.storeListing.findUnique({ where: { id: listingId } });
    if (!existing) throw new NotFoundError('Listing not found');
    if (existing.ownerUserId !== ownerUserId) throw new ForbiddenError('Cannot modify another store listing');
    const updated = await this.prisma.$transaction(async (tx) => {
      const rec = await tx.storeListing.update({ where: { id: listingId }, data });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'catalog.product_updated',
          eventVersion: '1.0',
          correlationId,
          payload: { storeId: rec.storeId, listingId: rec.id, productId: rec.productId, pricePaise: rec.pricePaise, isActive: rec.isListed },
        },
      });
      return rec;
    });
    await this.cache.invalidatePrefix('listings:');
    return updated;
  }

  async quoteItems(storeId: string, items: Array<{ listingId: string; quantity: number }>) {
    const listingIds = items.map((i) => i.listingId);
    const listings = await this.prisma.storeListing.findMany({
      where: { id: { in: listingIds }, storeId, isListed: true, isStoreActive: true },
      include: { product: true },
    });
    const byId = new Map(listings.map((l) => [l.id, l]));
    const quotedItems = items.map((item) => {
      const found = byId.get(item.listingId);
      if (!found) {
        return { listingId: item.listingId, found: false as const };
      }
      return {
        listingId: found.id,
        productId: found.productId,
        productName: found.product.name,
        unitLabel: found.product.unitLabel,
        unitPricePaise: found.pricePaise,
        lineTotalPaise: found.pricePaise * item.quantity,
        quantity: item.quantity,
        found: true as const,
      };
    });
    return {
      storeId,
      allFound: quotedItems.every((q) => q.found),
      quotedItems,
      subtotalPaise: quotedItems.reduce((acc, q) => acc + (q.found ? q.lineTotalPaise : 0), 0),
    };
  }

  async findAlternativeStoreQuotes(productIds: string[], quantities: Record<string, number>, excludeStoreId: string, candidateStoreIds: string[]) {
    const candidateIds = candidateStoreIds.filter((id) => id !== excludeStoreId);
    if (candidateIds.length === 0) return [];
    const listings = await this.prisma.storeListing.findMany({
      where: { storeId: { in: candidateIds }, productId: { in: productIds }, isListed: true, isStoreActive: true },
      include: { product: true },
    });
    const byStore = new Map<string, typeof listings>();
    for (const l of listings) {
      const list = byStore.get(l.storeId) ?? [];
      list.push(l);
      byStore.set(l.storeId, list);
    }
    const alternatives: Array<{
      storeId: string;
      storeName: string;
      subtotalPaise: number;
      items: Array<{ listingId: string; productId: string; name: string; pricePaise: number; quantity: number }>;
    }> = [];
    for (const [storeId, storeListings] of byStore.entries()) {
      const byProduct = new Map(storeListings.map((l) => [l.productId, l]));
      if (productIds.every((pid) => byProduct.has(pid))) {
        const items = productIds.map((pid) => {
          const l = byProduct.get(pid)!;
          const quantity = quantities[pid] ?? 1;
          return { listingId: l.id, productId: pid, name: l.product.name, pricePaise: l.pricePaise, quantity };
        });
        alternatives.push({
          storeId,
          storeName: storeListings[0]!.storeName,
          subtotalPaise: items.reduce((s, it) => s + it.pricePaise * it.quantity, 0),
          items,
        });
      }
    }
    return alternatives.sort((a, b) => a.subtotalPaise - b.subtotalPaise);
  }
}
