let cachedBase: string | null = null;
let inMemoryToken: string | null = null;

export function getPartnerToken(): string | null {
  return inMemoryToken;
}

export function clearPartnerToken() {
  inMemoryToken = null;
}

function readCsrfCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split(';').map((s) => s.trim()).find((s) => s.startsWith('zippit_csrf='));
  return match ? decodeURIComponent(match.slice('zippit_csrf='.length)) : undefined;
}

export async function getPartnerApiBase(): Promise<string> {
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

export interface PartnerUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
}

export async function refreshPartnerSession(): Promise<{ accessToken: string; user: PartnerUser } | null> {
  try {
    const csrf = readCsrfCookie();
    const res = await requestJson<{ accessToken: string; user: PartnerUser }>(
      '/auth/refresh',
      { method: 'POST', headers: csrf ? { 'X-CSRF-Token': csrf } : {} },
      false,
    );
    if (res.user.role !== 'DELIVERY_PARTNER') {
      clearPartnerToken();
      return null;
    }
    inMemoryToken = res.accessToken;
    return res;
  } catch {
    clearPartnerToken();
    return null;
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const base = await getPartnerApiBase();
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) headers.set('Authorization', `Bearer ${inMemoryToken}`);

  const res = await fetch(`${base}${path}`, { ...init, headers, credentials: 'include' });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    const refreshed = await refreshPartnerSession();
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

export interface PartnerProfile {
  id: string;
  fullName: string;
  phone: string;
  vehicleType: string;
  vehicleNumber: string;
  approvalStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'SUSPENDED' | 'REJECTED';
  availabilityStatus: 'OFFLINE' | 'ONLINE_AVAILABLE' | 'ON_DELIVERY';
  currentArea: string;
  currentLat: number;
  currentLng: number;
  activeAssignmentCount: number;
  completedDeliveries: number;
  ratingAvg: number;
}

export interface PartnerAssignment {
  id: string;
  orderId: string;
  orderNumber: string;
  storeName: string;
  pickupLat: number;
  pickupLng: number;
  deliveryLabel: string;
  deliveryArea: string;
  addressStatus?: 'PROTECTED_UNTIL_ACCEPTED' | 'REVEALED' | 'ARCHIVED';
  deliveryAddressLine: string | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
  status: 'OFFERED' | 'ACCEPTED' | 'PICKED_UP' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED' | 'EXPIRED';
  compensationPaise: number;
  offerExpiresAt: string | null;
  acceptedAt?: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
  createdAt?: string;
}

export interface PartnerEarningRow {
  id: string;
  orderId: string;
  compensationPaise: number;
  earnedAt?: string;
  settledAt?: string;
}

export const deliveryApi = {
  login: async (email: string, password: string) => {
    const res = await requestJson<{ mfaRequired: boolean; accessToken?: string; user: PartnerUser }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false,
    );
    if (res.user.role !== 'DELIVERY_PARTNER') {
      throw new Error('Delivery Partner account required.');
    }
    if (res.accessToken) inMemoryToken = res.accessToken;
    return res;
  },
  logout: async () => {
    const csrf = readCsrfCookie();
    await requestJson('/auth/logout', { method: 'POST', headers: csrf ? { 'X-CSRF-Token': csrf } : {} }, false).catch(() => {});
    clearPartnerToken();
  },
  getProfile: () => requestJson<{ partner: PartnerProfile }>('/delivery/partner/me'),
  registerProfile: (payload: {
    fullName: string;
    phone: string;
    vehicleType: 'TWO_WHEELER' | 'EV_SCOOTER' | 'BICYCLE';
    vehicleNumber: string;
    currentArea: string;
    currentLat: number;
    currentLng: number;
  }) => requestJson<{ partner: PartnerProfile }>('/delivery/partner/profile', { method: 'POST', body: JSON.stringify(payload) }),
  setAvailability: (status: 'OFFLINE' | 'ONLINE_AVAILABLE', lat?: number, lng?: number, area?: string) =>
    requestJson<{ partner: PartnerProfile }>('/delivery/partner/availability', {
      method: 'PUT',
      body: JSON.stringify({ status, ...(lat !== undefined && lng !== undefined ? { lat, lng, area } : {}) }),
    }),
  sendHeartbeat: (lat: number, lng: number, assignmentId?: string, source: 'GPS' | 'SIMULATOR' = 'GPS') =>
    requestJson('/delivery/partner/location', {
      method: 'POST',
      body: JSON.stringify({ lat, lng, assignmentId, source }),
    }),
  getAssignments: () => requestJson<{ assignments: PartnerAssignment[] }>('/delivery/partner/assignments'),
  acceptOffer: (id: string) =>
    requestJson<{ assignment: PartnerAssignment }>(`/delivery/partner/assignments/${id}/accept`, { method: 'POST' }),
  declineOffer: (id: string) =>
    requestJson<{ declined: boolean; reassigned: boolean }>(`/delivery/partner/assignments/${id}/decline`, { method: 'POST' }),
  advanceStatus: (id: string, status: 'PICKED_UP' | 'OUT_FOR_DELIVERY' | 'DELIVERED') =>
    requestJson<{ assignment: PartnerAssignment }>(`/delivery/partner/assignments/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  getEarnings: () =>
    requestJson<{ earnings: PartnerEarningRow[]; totalEarnedPaise: number }>('/payments/partner/earnings'),
  createTicket: (payload: { category: string; subject: string; description: string }) =>
    requestJson('/support/tickets', { method: 'POST', body: JSON.stringify(payload) }),
  getTickets: () =>
    requestJson<{ tickets: Array<{ id: string; ticketNumber: string; subject: string; status: string; createdAt?: string }> }>(
      '/support/tickets',
    ),
};
