import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { ConflictError, NotFoundError, type CacheClient } from '../lib/infra.js';

export interface VerifiedListing {
  listingId: string;
  storeId: string;
  storeName: string;
  productId: string;
  productName: string;
  unitLabel: string;
  imageUrl: string;
  pricePaise: number;
  isListed: boolean;
}

export type CatalogFetcher = (listingId: string) => Promise<VerifiedListing | null>;

export function createHttpCatalogFetcher(catalogBaseUrl: string): CatalogFetcher {
  return async (listingId: string) => {
    const res = await fetch(`${catalogBaseUrl}/api/v1/catalog/listings/${listingId}`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      listing?: {
        id: string;
        storeId: string;
        storeName: string;
        productId: string;
        pricePaise: number;
        isListed: boolean;
        isStoreActive: boolean;
        product: { name: string; unitLabel: string; imageUrl: string };
      };
    };
    const l = data.listing;
    if (!l || !l.isListed || !l.isStoreActive) return null;
    return {
      listingId: l.id,
      storeId: l.storeId,
      storeName: l.storeName,
      productId: l.productId,
      productName: l.product.name,
      unitLabel: l.product.unitLabel,
      imageUrl: l.product.imageUrl,
      pricePaise: l.pricePaise,
      isListed: l.isListed,
    };
  };
}

export class CartService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly cache: CacheClient,
    private readonly fetchListing: CatalogFetcher,
  ) {}

  private computeSummary(cart: { id: string; customerId: string; storeId: string | null; storeName: string | null; items: Array<{ id: string; listingId: string; productId: string; productName: string; unitLabel: string; imageUrl: string; unitPricePaise: number; quantity: number }> }) {
    const subtotalPaise = cart.items.reduce((s, it) => s + it.unitPricePaise * it.quantity, 0);
    const totalQuantity = cart.items.reduce((s, it) => s + it.quantity, 0);
    return { ...cart, subtotalPaise, totalQuantity };
  }

  async getCart(customerId: string) {
    const cached = await this.cache.getJson<ReturnType<CartService['computeSummary']>>(`user:${customerId}`);
    if (cached) return cached;
    let cart = await this.prisma.cart.findUnique({ where: { customerId }, include: { items: true } });
    if (!cart) {
      cart = await this.prisma.cart.create({ data: { id: crypto.randomUUID(), customerId }, include: { items: true } });
    }
    const summary = this.computeSummary(cart);
    await this.cache.setJson(`user:${customerId}`, summary, 120);
    return summary;
  }

  async addItem(customerId: string, listingId: string, quantity: number, replaceStore = false) {
    const verified = await this.fetchListing(listingId);
    if (!verified) throw new NotFoundError('Product listing is unavailable or inactive');

    const cart = await this.getCart(customerId);
    if (cart.storeId && cart.storeId !== verified.storeId && cart.items.length > 0 && !replaceStore) {
      throw new ConflictError(
        `Your cart contains items from ${cart.storeName ?? 'another store'}. Confirm replacing your cart before switching stores.`,
        'STORE_CONFLICT',
        { currentStoreId: cart.storeId, currentStoreName: cart.storeName, requestedStoreId: verified.storeId, requestedStoreName: verified.storeName },
      );
    }

    await this.prisma.$transaction(async (tx) => {
      if (cart.storeId && cart.storeId !== verified.storeId && replaceStore) {
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      }
      await tx.cart.update({ where: { id: cart.id }, data: { storeId: verified.storeId, storeName: verified.storeName } });
      const existing = await tx.cartItem.findUnique({ where: { cartId_listingId: { cartId: cart.id, listingId } } });
      if (existing) {
        await tx.cartItem.update({
          where: { id: existing.id },
          data: { quantity: existing.quantity + quantity, unitPricePaise: verified.pricePaise },
        });
      } else {
        await tx.cartItem.create({
          data: {
            id: crypto.randomUUID(),
            cartId: cart.id,
            listingId: verified.listingId,
            productId: verified.productId,
            productName: verified.productName,
            unitLabel: verified.unitLabel,
            imageUrl: verified.imageUrl,
            unitPricePaise: verified.pricePaise,
            quantity,
          },
        });
      }
    });

    await this.cache.del(`user:${customerId}`);
    return this.getCart(customerId);
  }

  async updateItemQty(customerId: string, listingId: string, quantity: number) {
    const cart = await this.getCart(customerId);
    const item = cart.items.find((i) => i.listingId === listingId);
    if (!item) throw new NotFoundError('Item not in cart');

    await this.prisma.$transaction(async (tx) => {
      if (quantity <= 0) {
        await tx.cartItem.delete({ where: { id: item.id } });
        const remaining = await tx.cartItem.count({ where: { cartId: cart.id } });
        if (remaining === 0) {
          await tx.cart.update({ where: { id: cart.id }, data: { storeId: null, storeName: null } });
        }
      } else {
        await tx.cartItem.update({ where: { id: item.id }, data: { quantity } });
      }
    });

    await this.cache.del(`user:${customerId}`);
    return this.getCart(customerId);
  }

  async clearCart(customerId: string) {
    const cart = await this.prisma.cart.findUnique({ where: { customerId } });
    if (!cart) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({ where: { id: cart.id }, data: { storeId: null, storeName: null } });
    });
    await this.cache.del(`user:${customerId}`);
  }
}
