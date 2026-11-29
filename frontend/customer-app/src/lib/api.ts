export interface RuntimeConfig {
  apiBaseUrl: string;
}

let cachedConfig: RuntimeConfig | null = null;
let inMemoryAccessToken: string | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function clearAccessToken(): void {
  inMemoryAccessToken = null;
}

export function readCsrfCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith('zippit_csrf='));
  return match ? decodeURIComponent(match.slice('zippit_csrf='.length)) : undefined;
}

export async function getApiBaseUrl(): Promise<string> {
  if (cachedConfig) return cachedConfig.apiBaseUrl;
  const envFallback = import.meta.env.VITE_API_BASE_URL || '/api/v1';
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as Partial<RuntimeConfig>;
      if (json.apiBaseUrl) {
        cachedConfig = { apiBaseUrl: json.apiBaseUrl.replace(/\/$/, '') };
        return cachedConfig.apiBaseUrl;
      }
    }
  } catch {
    // Fallback to build/default relative gateway path
  }
  cachedConfig = { apiBaseUrl: envFallback.replace(/\/$/, '') };
  return cachedConfig.apiBaseUrl;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

async function rawRequest<T>(path: string, init: RequestInit = {}, retryOn401 = true): Promise<T> {
  const base = await getApiBaseUrl();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAccessToken) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  const res = await fetch(`${base}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOn401 && !path.startsWith('/auth/')) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return rawRequest<T>(path, init, false);
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
      if (!data || typeof data !== 'object') throw new Error('Invalid response');
    } catch {
      throw new ApiError(res.status, 'INVALID_API_RESPONSE', 'The API gateway returned an invalid response. Check gateway availability and API routing, then retry.');
    }
  }
  if (!res.ok) {
    const errObj = (data.error as { code?: string; message?: string; details?: unknown } | undefined) ?? {};
    throw new ApiError(res.status, errObj.code ?? 'API_ERROR', errObj.message ?? `Request failed (${res.status})`, errObj.details);
  }
  return data as T;
}

export async function refreshSession(): Promise<{ accessToken: string; user: AuthUser } | null> {
  try {
    const csrf = readCsrfCookie();
    const data = await rawRequest<{ accessToken: string; user: AuthUser }>(
      '/auth/refresh',
      {
        method: 'POST',
        headers: csrf ? { 'X-CSRF-Token': csrf } : {},
      },
      false,
    );
    setAccessToken(data.accessToken);
    return data;
  } catch {
    clearAccessToken();
    return null;
  }
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: 'CUSTOMER' | 'ADMIN' | 'STORE_OWNER' | 'DELIVERY_PARTNER';
  status: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  sortOrder: number;
}

export interface NearbyStore {
  id: string;
  name: string;
  storeType?: string;
  description: string;
  area: string;
  areaName?: string;
  addressLine: string;
  isOpen: boolean;
  openingTime: string;
  closingTime: string;
  openingHours?: string;
  avgPrepMinutes: number;
  fulfillmentScore: number;
  serviceRadiusMeters: number;
  deliveryRadiusKm?: number;
  straightLineDistanceKm: number;
}

function normalizeNearbyStore(raw: Record<string, unknown>): NearbyStore {
  const area = String(raw.area ?? raw.areaName ?? 'Hyderabad');
  const openingTime = String(raw.openingTime ?? (typeof raw.openingHours === 'string' ? raw.openingHours.split('-')[0] : '07:00') ?? '07:00');
  const closingTime = String(raw.closingTime ?? (typeof raw.openingHours === 'string' ? raw.openingHours.split('-')[1] : '22:00') ?? '22:00');
  const radiusMeters =
    typeof raw.serviceRadiusMeters === 'number'
      ? raw.serviceRadiusMeters
      : typeof raw.deliveryRadiusKm === 'number'
        ? raw.deliveryRadiusKm * 1000
        : 5000;

  return {
    id: String(raw.id),
    name: String(raw.name ?? 'Partner Store'),
    storeType: typeof raw.storeType === 'string' ? raw.storeType : undefined,
    description: String(raw.description ?? ''),
    area,
    areaName: area,
    addressLine: String(raw.addressLine ?? area),
    isOpen: Boolean(raw.isOpen),
    openingTime,
    closingTime,
    openingHours: `${openingTime}–${closingTime}`,
    avgPrepMinutes: Number(raw.avgPrepMinutes ?? 15),
    fulfillmentScore: Number(raw.fulfillmentScore ?? 0.95),
    serviceRadiusMeters: radiusMeters,
    deliveryRadiusKm: Math.round((radiusMeters / 1000) * 10) / 10,
    straightLineDistanceKm: Number(raw.straightLineDistanceKm ?? 0),
  };
}

export interface ListingItem {
  id: string;
  storeId: string;
  storeName: string;
  productId: string;
  pricePaise: number;
  mrpPaise: number;
  isListed: boolean;
  product: {
    id: string;
    sku: string;
    name: string;
    brand: string;
    description: string;
    unitLabel: string;
    imageUrl: string;
    category: { id: string; name: string; slug: string };
  };
}

export interface StockAvailability {
  listingId: string;
  onHandQty?: number;
  reservedQty?: number;
  availableQty: number;
  lowStockThreshold?: number;
  stockStatus: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
}

export interface FeePolicy {
  deliveryChargePaise: number;
  freeDeliveryThresholdPaise: number;
  platformFeePaise: number;
  storeCommissionBps: number;
}

export interface CartState {
  id?: string;
  storeId: string | null;
  items: Array<{ listingId: string; quantity: number }>;
}

export interface CustomerAddress {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  addressLine1: string;
  areaName: string;
  city: string;
  pincode: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  status: string;
  deliveryLabel: string;
  deliveryArea: string;
  deliveryAddressLine: string;
  subtotalPaise: number;
  deliveryChargePaise: number;
  platformFeePaise: number;
  totalPaise: number;
  paymentMethod: string | null;
  confirmationExpiresAt: string;
  rejectionReason: string | null;
  alternativeOptions: Array<{
    storeId: string;
    storeName: string;
    subtotalPaise: number;
    totalPaise: number;
    priceDeltaPaise: number;
    items: Array<{ listingId: string; productId: string; name: string; pricePaise: number; quantity: number }>;
  }> | null;
  items: Array<{ id: string; listingId: string; productId: string; productName: string; unitLabel: string; unitPricePaise: number; quantity: number; lineTotalPaise: number }>;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  eventType: string;
  status: 'SENT' | 'READ' | 'FAILED';
  createdAt: string;
}

export const api = {
  login: async (email: string, password: string) => {
    const res = await rawRequest<{ mfaRequired: boolean; accessToken?: string; user: AuthUser }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false,
    );
    if (res.accessToken) setAccessToken(res.accessToken);
    return res;
  },
  register: (payload: { fullName: string; email: string; phone?: string; password: string }) =>
    rawRequest<{ user: AuthUser }>('/auth/register', { method: 'POST', body: JSON.stringify({ ...payload, role: 'CUSTOMER' }) }, false),
  logout: async () => {
    const csrf = readCsrfCookie();
    await rawRequest('/auth/logout', { method: 'POST', headers: csrf ? { 'X-CSRF-Token': csrf } : {} }, false).catch(() => {});
    clearAccessToken();
  },
  getCategories: () => rawRequest<{ categories: Category[] }>('/catalog/categories'),
  getNearbyStores: async (lat: number, lng: number) => {
    const raw = await rawRequest<{ stores: Array<Record<string, unknown>> }>(
      `/stores/nearby?lat=${lat}&lng=${lng}&includeClosed=true`,
    );
    return { stores: (raw.stores ?? []).map(normalizeNearbyStore) };
  },
  getListings: async (params: { category?: string; storeId?: string; storeIds?: string[]; q?: string; page?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.storeId) qs.set('storeId', params.storeId);
    if (params.storeIds && params.storeIds.length > 0) qs.set('storeIds', params.storeIds.join(','));
    if (params.q) qs.set('q', params.q);
    if (params.page) qs.set('page', String(params.page));
    qs.set('limit', String(params.limit ?? 60));
    const res = await rawRequest<{ items: ListingItem[]; total?: number; pagination?: { total: number } }>(
      `/catalog/listings?${qs.toString()}`,
    );
    return { items: res.items ?? [], total: res.total ?? res.pagination?.total ?? (res.items?.length ?? 0) };
  },
  getListingDetails: async (listingId: string) => {
    const raw = await rawRequest<{ listing: ListingItem; alternatives?: ListingItem[]; alternativeStoreListings?: ListingItem[] }>(
      `/catalog/listings/${listingId}`,
    );
    return {
      listing: raw.listing,
      alternatives: raw.alternatives ?? raw.alternativeStoreListings ?? [],
    };
  },
  getAvailability: async (listingIds: string[]) => {
    if (listingIds.length === 0) return { items: [] as StockAvailability[] };
    const raw = await rawRequest<{ items: Array<StockAvailability & { availabilityStatus?: StockAvailability['stockStatus'] }> }>(
      `/inventory/availability?listingIds=${listingIds.join(',')}`,
    );
    return {
      items: (raw.items ?? []).map((item) => ({
        ...item,
        stockStatus: item.stockStatus ?? item.availabilityStatus ?? (item.availableQty <= 0 ? 'OUT_OF_STOCK' : 'IN_STOCK'),
      })),
    };
  },
  getFeePolicy: async (): Promise<{ policy: FeePolicy }> => {
    const raw = await rawRequest<{ policy: Partial<FeePolicy> }>('/payments/policy');
    return {
      policy: {
        deliveryChargePaise: raw.policy.deliveryChargePaise ?? 3000,
        freeDeliveryThresholdPaise: raw.policy.freeDeliveryThresholdPaise ?? 59900,
        platformFeePaise: raw.policy.platformFeePaise ?? 500,
        storeCommissionBps: raw.policy.storeCommissionBps ?? 1000,
      },
    };
  },
  getCart: () => rawRequest<{ cart: CartState }>('/cart'),
  addToCart: (listingId: string, quantity = 1, replaceStore = false) =>
    rawRequest<{ cart: CartState }>('/cart/items', { method: 'POST', body: JSON.stringify({ listingId, quantity, replaceStore }) }),
  updateCartQty: (listingId: string, quantity: number) =>
    rawRequest<{ cart: CartState }>(`/cart/items/${listingId}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }),
  clearCart: () => rawRequest<void>('/cart', { method: 'DELETE' }),
  getAddresses: () => rawRequest<{ addresses: CustomerAddress[] }>('/users/me/addresses'),
  createAddress: (payload: Omit<CustomerAddress, 'id'>) =>
    rawRequest<{ address: CustomerAddress }>('/users/me/addresses', { method: 'POST', body: JSON.stringify(payload) }),
  createOrder: (
    payload: {
      storeId: string;
      deliveryAddressId?: string;
      deliveryLabel: string;
      deliveryArea: string;
      deliveryAddressLine: string;
      deliveryLat: number;
      deliveryLng: number;
      items: Array<{ listingId: string; quantity: number }>;
    },
    idempotencyKey: string,
  ) =>
    rawRequest<{ order: OrderRecord; idempotentReplay: boolean }>('/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    }),
  payOrder: (orderId: string, method: 'UPI_SIM' | 'CARD_SIM' | 'COD_SIM', simulateOutcome: 'SUCCESS' | 'FAIL', idempotencyKey: string) =>
    rawRequest<{ order: OrderRecord }>(`/orders/${orderId}/pay`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ method, simulateOutcome }),
    }),
  confirmAlternative: (orderId: string, storeId: string, expectedTotalPaise: number, idempotencyKey: string) =>
    rawRequest<{ order: OrderRecord }>(`/orders/${orderId}/confirm-alternative`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ storeId, expectedTotalPaise }),
    }),
  cancelOrder: (orderId: string, reason: string) =>
    rawRequest<{ order: OrderRecord }>(`/orders/${orderId}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  listOrders: () => rawRequest<{ orders: OrderRecord[] }>('/orders'),
  getOrderTracking: (orderId: string) =>
    rawRequest<{
      tracking: {
        status: string;
        partner: { fullName: string; vehicleType: string; ratingAvg: number } | null;
        liveLocation: { lat: number; lng: number } | null;
      };
    }>(`/delivery/orders/${orderId}/tracking`),
  getNotifications: () => rawRequest<{ notifications: NotificationItem[] }>('/notifications'),
  markAllNotificationsRead: () => rawRequest('/notifications/read-all', { method: 'POST' }),
  submitFeedback: (payload: { orderId: string; storeId: string; storeRating: number; deliveryRating: number; comment?: string }) =>
    rawRequest('/support/feedback', { method: 'POST', body: JSON.stringify(payload) }),
  createTicket: (payload: { category: string; subject: string; description: string; orderId?: string }) =>
    rawRequest('/support/tickets', { method: 'POST', body: JSON.stringify(payload) }),
  getTickets: () =>
    rawRequest<{ tickets: Array<{ id: string; ticketNumber: string; subject: string; status: string; resolutionNote: string | null }> }>(
      '/support/tickets',
    ),
};
