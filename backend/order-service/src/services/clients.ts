import type { AppConfig } from '../config/env.js';
import type { AuthManager, ServiceMetrics } from '../lib/infra.js';

export interface StoreCheckResult {
  serviceable: boolean;
  reason: string;
  straightLineDistanceKm: number;
  store: {
    id: string;
    name: string;
    ownerUserId: string;
    latitude: number;
    longitude: number;
    avgPrepMinutes: number;
    fulfillmentScore: number;
  };
}

export interface NearbyStoreCandidate {
  id: string;
  name: string;
  ownerUserId?: string;
  latitude: number;
  longitude: number;
  avgPrepMinutes: number;
  fulfillmentScore: number;
  straightLineDistanceKm: number;
}

export interface CatalogQuoteItem {
  listingId: string;
  productId: string;
  productName: string;
  unitLabel: string;
  unitPricePaise: number;
  lineTotalPaise: number;
  quantity: number;
  found: true;
}

export interface OrderClients {
  checkStoreServiceability: (storeId: string, lat: number, lng: number, corrId: string) => Promise<StoreCheckResult>;
  findNearbyStores: (lat: number, lng: number, corrId: string) => Promise<NearbyStoreCandidate[]>;
  quoteCatalog: (storeId: string, items: Array<{ listingId: string; quantity: number }>, corrId: string) => Promise<{ allFound: boolean; subtotalPaise: number; quotedItems: Array<CatalogQuoteItem | { listingId: string; found: false }> }>;
  findAlternativeStores: (productIds: string[], quantities: Record<string, number>, excludeStoreId: string, candidateStoreIds: string[], corrId: string) => Promise<Array<{ storeId: string; storeName: string; subtotalPaise: number; items: Array<{ listingId: string; productId: string; name: string; pricePaise: number; quantity: number }> }>>;
  checkInventoryBatch: (listingIds: string[], corrId: string) => Promise<Array<{ listingId: string; storeId: string; availableQty: number }>>;
  reserveInventory: (orderId: string, storeId: string, items: Array<{ listingId: string; quantity: number }>, ttlSeconds: number, corrId: string) => Promise<{ reservationId: string }>;
  commitInventory: (orderId: string, corrId: string) => Promise<void>;
  releaseInventory: (orderId: string, reason: string, corrId: string) => Promise<void>;
  quoteFees: (subtotalPaise: number, corrId: string) => Promise<{ deliveryChargePaise: number; platformFeePaise: number; customerTotalPaise: number }>;
  simulatePayment: (payload: { orderId: string; customerId: string; storeId: string; storeOwnerUserId: string; subtotalPaise: number; method: 'UPI_SIM' | 'CARD_SIM' | 'COD_SIM'; idempotencyKey: string; simulateOutcome?: 'SUCCESS' | 'FAIL' }, corrId: string) => Promise<{ status: 'SUCCEEDED' | 'FAILED'; failureReason?: string | null }>;
  refundPayment: (orderId: string, reason: string, corrId: string) => Promise<void>;
  clearCart: (customerId: string, corrId: string) => Promise<void>;
}

async function callWithRetry<T>(targetService: string, fn: () => Promise<T>, metrics: ServiceMetrics, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        metrics.sagaRetriesTotal.inc({ target: targetService });
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1) + Math.floor(Math.random() * 50)));
      }
    }
  }
  throw lastErr;
}

export function createHttpOrderClients(config: AppConfig, auth: AuthManager, metrics: ServiceMetrics): OrderClients {
  async function postJson<T>(baseUrl: string, targetService: string, path: string, body: unknown, corrId: string): Promise<T> {
    return callWithRetry(
      targetService,
      async () => {
        const token = await auth.signServiceToken(targetService);
        const res = await fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-service-token': token, 'x-correlation-id': corrId },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) {
          const text = await res.text();
          throw new Error(`${targetService} ${res.status}: ${text}`);
        }
        return (await res.json()) as T;
      },
      metrics,
      1,
    );
  }

  return {
    async checkStoreServiceability(storeId, lat, lng, corrId) {
      const token = await auth.signServiceToken('store-service');
      const res = await fetch(`${config.storeServiceUrl}/api/v1/stores/internal/${storeId}/serviceability?lat=${lat}&lng=${lng}`, {
        headers: { 'x-service-token': token, 'x-correlation-id': corrId },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error('Store serviceability check failed');
      return (await res.json()) as StoreCheckResult;
    },
    async findNearbyStores(lat, lng, corrId) {
      const res = await fetch(`${config.storeServiceUrl}/api/v1/stores/nearby?lat=${lat}&lng=${lng}`, {
        headers: { 'x-correlation-id': corrId },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { stores?: NearbyStoreCandidate[] };
      return data.stores ?? [];
    },
    quoteCatalog: (storeId, items, corrId) => postJson(config.catalogServiceUrl, 'catalog-service', '/api/v1/catalog/internal/quote', { storeId, items }, corrId),
    async findAlternativeStores(productIds, quantities, excludeStoreId, candidateStoreIds, corrId) {
      const data = await postJson<{ alternatives: Array<{ storeId: string; storeName: string; subtotalPaise: number; items: Array<{ listingId: string; productId: string; name: string; pricePaise: number; quantity: number }> }> }>(
        config.catalogServiceUrl, 'catalog-service', '/api/v1/catalog/internal/alternatives', { productIds, quantities, excludeStoreId, candidateStoreIds }, corrId,
      );
      return data.alternatives;
    },
    async checkInventoryBatch(listingIds, corrId) {
      const data = await postJson<{ items: Array<{ listingId: string; storeId: string; availableQty: number }> }>(
        config.inventoryServiceUrl, 'inventory-service', '/api/v1/inventory/internal/availability-batch', { listingIds }, corrId,
      );
      return data.items;
    },
    async reserveInventory(orderId, storeId, items, ttlSeconds, corrId) {
      const data = await postJson<{ reservation: { id: string } }>(
        config.inventoryServiceUrl, 'inventory-service', '/api/v1/inventory/internal/reserve', { orderId, storeId, items, ttlSeconds }, corrId,
      );
      return { reservationId: data.reservation.id };
    },
    async commitInventory(orderId, corrId) {
      await postJson(config.inventoryServiceUrl, 'inventory-service', '/api/v1/inventory/internal/commit', { orderId }, corrId);
    },
    async releaseInventory(orderId, reason, corrId) {
      await postJson(config.inventoryServiceUrl, 'inventory-service', '/api/v1/inventory/internal/release', { orderId, reason }, corrId);
    },
    quoteFees: (subtotalPaise, corrId) => postJson(config.paymentServiceUrl, 'payment-service', '/api/v1/payments/internal/quote', { subtotalPaise }, corrId),
    async simulatePayment(payload, corrId) {
      const data = await postJson<{ payment: { status: 'SUCCEEDED' | 'FAILED'; failureReason?: string | null } }>(
        config.paymentServiceUrl, 'payment-service', '/api/v1/payments/internal/simulate', payload, corrId,
      );
      return data.payment;
    },
    async refundPayment(orderId, reason, corrId) {
      await postJson(config.paymentServiceUrl, 'payment-service', '/api/v1/payments/internal/refund', { orderId, reason }, corrId);
    },
    async clearCart(customerId, corrId) {
      const token = await auth.signServiceToken('cart-service');
      await fetch(`${config.cartServiceUrl}/api/v1/cart/internal/${customerId}`, {
        method: 'DELETE',
        headers: { 'x-service-token': token, 'x-correlation-id': corrId },
        signal: AbortSignal.timeout(3000),
      }).catch(() => {});
    },
  };
}
