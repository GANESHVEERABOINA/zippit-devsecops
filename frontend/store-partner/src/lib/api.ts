let cachedBase: string | null = null;
let inMemoryToken: string | null = null;

export function getStoreToken(): string | null {
  return inMemoryToken;
}

export function clearStoreToken() {
  inMemoryToken = null;
}

function readCsrfCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split(';').map((s) => s.trim()).find((s) => s.startsWith('zippit_csrf='));
  return match ? decodeURIComponent(match.slice('zippit_csrf='.length)) : undefined;
}

export async function getStoreApiBase(): Promise<string> {
  if (cachedBase) return cachedBase;
  const fallback = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');
  try {
    const r = await fetch('/config.json', { cache: 'no-store' });
    if (r.ok) {
      const cfg = (await r.json()) as { apiBaseUrl?: string };
      if (cfg.apiBaseUrl) {
        const clean = cfg.apiBaseUrl.replace(/\/$/, '');
        cachedBase = clean;
        return clean;
      }
    }
  } catch { /* fallback */ }
  cachedBase = fallback;
  return fallback;
}

export interface StoreOwnerUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
}

export async function refreshStoreSession(): Promise<{ accessToken: string; user: StoreOwnerUser } | null> {
  try {
    const csrf = readCsrfCookie();
    const res = await requestJson<{ accessToken: string; user: StoreOwnerUser }>(
      '/auth/refresh',
      { method: 'POST', headers: csrf ? { 'X-CSRF-Token': csrf } : {} },
      false,
    );
    if (res.user.role !== 'STORE_OWNER') {
      clearStoreToken();
      return null;
    }
    inMemoryToken = res.accessToken;
    return res;
  } catch {
    clearStoreToken();
    return null;
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const base = await getStoreApiBase();
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) headers.set('Authorization', `Bearer ${inMemoryToken}`);

  const res = await fetch(`${base}${path}`, { ...init, headers, credentials: 'include' });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    const refreshed = await refreshStoreSession();
    if (refreshed) return requestJson<T>(path, init, false);
  }
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const err = (body.error as { message?: string } | undefined) ?? {};
    throw new Error(err.message ?? `Request failed (${res.status})`);
  }
  return body as T;
}

export type StoreCategoryType =
  | 'SUPERMARKET'
  | 'GROCERY_DAIRY'
  | 'FRUITS_VEGETABLES'
  | 'RESTAURANT'
  | 'MEAT_FISH'
  | 'BAKERY_SWEETS';

export interface PartnerStore {
  id: string;
  name: string;
  storeType: StoreCategoryType;
  description: string;
  area: string;
  city: string;
  addressLine: string;
  pincode: string;
  approvalStatus: string;
  isOpen: boolean;
  openingTime: string;
  closingTime: string;
  avgPrepMinutes: number;
  serviceRadiusMeters: number;
}

function normalizePartnerStore(raw: Record<string, unknown>): PartnerStore {
  const area = String(raw.area ?? raw.areaName ?? 'Hyderabad');
  const openingTime = String(
    raw.openingTime ?? (typeof raw.openingHours === 'string' ? raw.openingHours.split('-')[0] : '07:00') ?? '07:00',
  );
  const closingTime = String(
    raw.closingTime ?? (typeof raw.openingHours === 'string' ? raw.openingHours.split('-')[1] : '22:00') ?? '22:00',
  );
  const serviceRadiusMeters =
    typeof raw.serviceRadiusMeters === 'number'
      ? raw.serviceRadiusMeters
      : typeof raw.deliveryRadiusKm === 'number'
        ? raw.deliveryRadiusKm * 1000
        : 5000;

  return {
    id: String(raw.id),
    name: String(raw.name ?? 'Partner Store'),
    storeType: (raw.storeType as StoreCategoryType) ?? 'SUPERMARKET',
    description: String(raw.description ?? ''),
    area,
    city: String(raw.city ?? 'Hyderabad'),
    addressLine: String(raw.addressLine ?? area),
    pincode: String(raw.pincode ?? '500016'),
    approvalStatus: String(raw.approvalStatus ?? 'PENDING_APPROVAL'),
    isOpen: Boolean(raw.isOpen),
    openingTime,
    closingTime,
    avgPrepMinutes: Number(raw.avgPrepMinutes ?? 15),
    serviceRadiusMeters,
  };
}

export interface StoreOrder {
  id: string;
  storeId?: string;
  orderNumber: string;
  storeName: string;
  status: string;
  deliveryLabel?: string;
  deliveryArea: string;
  deliveryAddressLine?: string;
  subtotalPaise: number;
  deliveryChargePaise?: number;
  platformFeePaise?: number;
  totalPaise: number;
  paymentMethod?: string | null;
  confirmationExpiresAt?: string;
  items: Array<{
    id: string;
    productName: string;
    unitLabel: string;
    unitPricePaise?: number;
    quantity: number;
    lineTotalPaise: number;
  }>;
  history?: Array<{ id: string; fromStatus: string | null; toStatus: string; actorRole: string; note?: string | null; createdAt: string }>;
  createdAt: string;
}

export interface StoreInventoryRow {
  listingId: string;
  productId: string;
  onHandQty: number;
  reservedQty: number;
  availableQty: number;
  lowStockThreshold: number;
  availabilityStatus?: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
}

export interface InventoryAdjustmentRow {
  id: string;
  listingId: string;
  adjustmentType: string;
  quantityDelta: number;
  onHandAfter: number;
  reason: string;
  createdAt: string;
}

export interface OwnerListing {
  id: string;
  storeId: string;
  pricePaise: number;
  mrpPaise: number;
  isListed: boolean;
  product: { id: string; sku: string; name: string; unitLabel: string; brand: string };
}

export interface SettlementRecord {
  id: string;
  orderId: string;
  storeId: string;
  grossSubtotalPaise: number;
  commissionPaise: number;
  platformFeePaise?: number;
  netSettlementPaise: number;
  status: string;
  settledAt?: string;
}

export const storeApi = {
  login: async (email: string, password: string) => {
    const res = await requestJson<{ mfaRequired: boolean; accessToken?: string; user: StoreOwnerUser }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false,
    );
    if (res.user.role !== 'STORE_OWNER') {
      throw new Error('Store Owner account required.');
    }
    if (res.accessToken) inMemoryToken = res.accessToken;
    return res;
  },
  logout: async () => {
    const csrf = readCsrfCookie();
    await requestJson('/auth/logout', { method: 'POST', headers: csrf ? { 'X-CSRF-Token': csrf } : {} }, false).catch(() => {});
    clearStoreToken();
  },
  getMyStores: async () => {
    const raw = await requestJson<{ stores: Array<Record<string, unknown>> }>('/stores/mine');
    return { stores: (raw.stores ?? []).map(normalizePartnerStore) };
  },
  registerStore: (payload: {
    name: string;
    storeType: StoreCategoryType;
    description: string;
    area: string;
    city: string;
    addressLine: string;
    pincode: string;
    latitude: number;
    longitude: number;
    openingTime: string;
    closingTime: string;
    serviceRadiusMeters: number;
  }) => requestJson<{ store: PartnerStore }>('/stores', { method: 'POST', body: JSON.stringify(payload) }),
  updateStore: async (
    storeId: string,
    patch: { isOpen?: boolean; openingTime?: string; closingTime?: string; description?: string; serviceRadiusMeters?: number },
  ) => {
    const raw = await requestJson<{ store: Record<string, unknown> }>(`/stores/${storeId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return { store: normalizePartnerStore(raw.store) };
  },
  getStoreOrders: (params?: {
    storeId?: string;
    status?: string;
    q?: string;
    sort?: 'newest' | 'oldest' | 'highest_total';
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.storeId) qs.set('storeId', params.storeId);
    if (params?.status) qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qstr = qs.toString();
    return requestJson<{
      orders: StoreOrder[];
      total?: number;
      page?: number;
      limit?: number;
      statusCounts?: Record<string, number>;
    }>(`/orders/store${qstr ? `?${qstr}` : ''}`);
  },
  confirmOrder: (orderId: string) => requestJson(`/orders/store/${orderId}/confirm`, { method: 'POST' }),
  rejectOrder: (orderId: string, reason: string) =>
    requestJson(`/orders/store/${orderId}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  advanceFulfillment: (orderId: string, status: 'PREPARING' | 'READY_FOR_PICKUP') =>
    requestJson(`/orders/store/${orderId}/fulfillment`, { method: 'POST', body: JSON.stringify({ status }) }),
  getOwnerListings: (storeId?: string) =>
    requestJson<{ listings: OwnerListing[] }>(`/catalog/owner/listings${storeId ? `?storeId=${storeId}` : ''}`),
  updateListingPrice: (listingId: string, pricePaise: number, isListed: boolean) =>
    requestJson(`/catalog/owner/listings/${listingId}`, { method: 'PATCH', body: JSON.stringify({ pricePaise, isListed }) }),
  getOwnerInventory: (storeId?: string) =>
    requestJson<{ items: StoreInventoryRow[] }>(`/inventory/owner/items${storeId ? `?storeId=${storeId}` : ''}`),
  getStoreAdjustments: (storeId: string) =>
    requestJson<{ adjustments: InventoryAdjustmentRow[] }>(`/inventory/owner/stores/${storeId}/adjustments`),
  adjustInventory: (
    listingId: string,
    payload: {
      type: 'RESTOCK' | 'OFFLINE_SALE' | 'PHYSICAL_RECONCILIATION' | 'DAMAGE_WRITE_OFF' | 'ORDER_DISCREPANCY';
      quantityDelta: number;
      newPhysicalOnHand?: number;
      reason: string;
    },
  ) => requestJson(`/inventory/owner/items/${listingId}/adjust`, { method: 'POST', body: JSON.stringify(payload) }),
  getSettlements: () =>
    requestJson<{ settlements: SettlementRecord[]; totalNetPaise: number }>('/payments/store/settlements'),
};
