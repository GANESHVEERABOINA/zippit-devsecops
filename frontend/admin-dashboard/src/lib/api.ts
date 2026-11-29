let cachedBase: string | null = null;
let inMemoryToken: string | null = null;

export function getAdminToken(): string | null {
  return inMemoryToken;
}

export function clearAdminToken() {
  inMemoryToken = null;
}

function readCsrfCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split(';').map((s) => s.trim()).find((s) => s.startsWith('zippit_csrf='));
  return match ? decodeURIComponent(match.slice('zippit_csrf='.length)) : undefined;
}

export async function getAdminApiBase(): Promise<string> {
  if (cachedBase) return cachedBase;
  const fallback = import.meta.env.VITE_API_BASE_URL || '/api/v1';
  try {
    const r = await fetch('/config.json', { cache: 'no-store' });
    if (r.ok) {
      const cfg = (await r.json()) as { apiBaseUrl?: string };
      if (cfg.apiBaseUrl) {
        cachedBase = cfg.apiBaseUrl.replace(/\/$/, '');
        return cachedBase;
      }
    }
  } catch { /* fallback */ }
  const resolved = fallback.replace(/\/$/, '');
  cachedBase = resolved;
  return resolved;
}

export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  status: string;
  mfaVerified?: boolean;
}

export async function refreshAdminSession(): Promise<{ accessToken: string; user: AdminUser } | null> {
  try {
    const csrf = readCsrfCookie();
    const res = await requestJson<{ accessToken: string; user: AdminUser }>(
      '/auth/refresh',
      { method: 'POST', headers: csrf ? { 'X-CSRF-Token': csrf } : {} },
      false,
    );
    if (res.user.role !== 'ADMIN') {
      clearAdminToken();
      return null;
    }
    inMemoryToken = res.accessToken;
    return res;
  } catch {
    clearAdminToken();
    return null;
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const base = await getAdminApiBase();
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) headers.set('Authorization', `Bearer ${inMemoryToken}`);

  const res = await fetch(`${base}${path}`, { ...init, headers, credentials: 'include' });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    const refreshed = await refreshAdminSession();
    if (refreshed) return requestJson<T>(path, init, false);
  }
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const err = (body.error as { code?: string; message?: string } | undefined) ?? {};
    throw new AdminApiError(res.status, err.code ?? 'API_ERROR', err.message ?? `Request failed (${res.status})`);
  }
  return body as T;
}

export interface AdminStoreRow {
  id: string;
  name: string;
  storeType?: string;
  area: string;
  city?: string;
  approvalStatus: string;
  isOpen: boolean;
  openingTime?: string;
  closingTime?: string;
  serviceRadiusMeters?: number;
}

export interface AdminTransactionRow {
  id: string;
  orderId: string;
  method: string;
  status: string;
  customerTotalPaise: number;
  platformGrossRevPaise: number;
  storeNetSettlementPaise: number;
  createdAt: string;
}

export interface AdminSettlementRow {
  id: string;
  orderId: string;
  storeId: string;
  grossSubtotalPaise: number;
  commissionPaise: number;
  netSettlementPaise: number;
  status: string;
  settledAt?: string;
}

export interface AdminAnalyticsPayload {
  policy: {
    deliveryChargePaise: number;
    freeDeliveryThresholdPaise: number;
    platformFeePaise: number;
    storeCommissionBps: number;
  };
  summary: {
    totalTransactions: number;
    succeededCount: number;
    refundedCount: number;
    failedCount: number;
    totalGrossMerchandisePaise: number;
    totalPlatformGrossRevenuePaise: number;
    totalStoreNetSettlementPaise: number;
    totalPartnerCompensationPaise: number;
  };
  transactions: AdminTransactionRow[];
  settlements: AdminSettlementRow[];
}

export const adminApi = {
  loginStep1: (email: string, password: string) =>
    requestJson<{ mfaRequired: boolean; mfaChallengeToken?: string; accessToken?: string; user: AdminUser }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false,
    ),
  verifyMfaStep2: async (mfaChallengeToken: string, totpCode: string) => {
    const res = await requestJson<{ accessToken: string; user: AdminUser }>(
      '/auth/mfa/verify',
      { method: 'POST', body: JSON.stringify({ mfaChallengeToken, totpCode }) },
      false,
    );
    inMemoryToken = res.accessToken;
    return res;
  },
  logout: async () => {
    const csrf = readCsrfCookie();
    await requestJson('/auth/logout', { method: 'POST', headers: csrf ? { 'X-CSRF-Token': csrf } : {} }, false).catch(() => {});
    clearAdminToken();
  },
  getAnalytics: async (): Promise<AdminAnalyticsPayload> => {
    const raw = await requestJson<{
      policy: Partial<AdminAnalyticsPayload['policy']>;
      summary: Record<string, number>;
      payments?: AdminTransactionRow[];
      transactions?: AdminTransactionRow[];
      settlements?: AdminSettlementRow[];
    }>('/payments/admin/analytics');

    return {
      policy: {
        deliveryChargePaise: raw.policy?.deliveryChargePaise ?? 3000,
        freeDeliveryThresholdPaise: raw.policy?.freeDeliveryThresholdPaise ?? 59900,
        platformFeePaise: raw.policy?.platformFeePaise ?? 500,
        storeCommissionBps: raw.policy?.storeCommissionBps ?? 1000,
      },
      summary: {
        totalTransactions: raw.summary?.totalTransactions ?? 0,
        succeededCount: raw.summary?.succeededCount ?? 0,
        refundedCount: raw.summary?.refundedCount ?? 0,
        failedCount: raw.summary?.failedCount ?? 0,
        totalGrossMerchandisePaise:
          raw.summary?.totalGrossMerchandisePaise ?? raw.summary?.totalGrossVolumePaise ?? 0,
        totalPlatformGrossRevenuePaise:
          raw.summary?.totalPlatformGrossRevenuePaise ?? raw.summary?.totalPlatformGrossRevPaise ?? 0,
        totalStoreNetSettlementPaise:
          raw.summary?.totalStoreNetSettlementPaise ?? raw.summary?.totalStoreNetPaise ?? 0,
        totalPartnerCompensationPaise:
          raw.summary?.totalPartnerCompensationPaise ?? raw.summary?.totalPartnerPaidPaise ?? 0,
      },
      transactions: raw.transactions ?? raw.payments ?? [],
      settlements: raw.settlements ?? [],
    };
  },
  updateFeePolicy: (patch: {
    deliveryChargePaise?: number;
    freeDeliveryThresholdPaise?: number;
    platformFeePaise?: number;
    storeCommissionBps?: number;
  }) => requestJson('/payments/admin/policy', { method: 'PATCH', body: JSON.stringify(patch) }),
  getStores: async (): Promise<{ stores: AdminStoreRow[] }> => {
    const raw = await requestJson<{ stores: Array<Record<string, unknown>> }>('/stores/admin/all');
    return {
      stores: (raw.stores ?? []).map((s) => ({
        id: String(s.id),
        name: String(s.name ?? 'Store'),
        storeType: typeof s.storeType === 'string' ? s.storeType : undefined,
        area: String(s.area ?? s.areaName ?? 'Hyderabad'),
        city: typeof s.city === 'string' ? s.city : 'Hyderabad',
        approvalStatus: String(s.approvalStatus ?? 'PENDING_APPROVAL'),
        isOpen: Boolean(s.isOpen),
        openingTime: typeof s.openingTime === 'string' ? s.openingTime : undefined,
        closingTime: typeof s.closingTime === 'string' ? s.closingTime : undefined,
        serviceRadiusMeters: typeof s.serviceRadiusMeters === 'number' ? s.serviceRadiusMeters : undefined,
      })),
    };
  },
  reviewStore: (storeId: string, decision: 'APPROVED' | 'REJECTED' | 'SUSPENDED', reason?: string) =>
    requestJson(`/stores/admin/${storeId}/decision`, { method: 'POST', body: JSON.stringify({ decision, reason }) }),
  getPartners: () =>
    requestJson<{
      partners: Array<{
        id: string;
        fullName: string;
        vehicleType: string;
        vehicleNumber: string;
        currentArea: string;
        approvalStatus: string;
        availabilityStatus: string;
        completedDeliveries: number;
      }>;
    }>('/delivery/admin/partners'),
  reviewPartner: (partnerId: string, approvalStatus: 'APPROVED' | 'REJECTED' | 'SUSPENDED') =>
    requestJson(`/delivery/admin/partners/${partnerId}/review`, { method: 'PATCH', body: JSON.stringify({ approvalStatus }) }),
  getCategories: () =>
    requestJson<{ categories: Array<{ id: string; name: string; slug: string; description?: string; imageUrl?: string; isActive: boolean; sortOrder: number }> }>(
      '/catalog/categories?includeInactive=true',
    ),
  createCategory: (payload: { name: string; slug: string; description: string; imageUrl: string; sortOrder: number }) =>
    requestJson('/catalog/admin/categories', { method: 'POST', body: JSON.stringify(payload) }),
  toggleCategory: (id: string, isActive: boolean) =>
    requestJson(`/catalog/admin/categories/${id}`, { method: 'PATCH', body: JSON.stringify({ isActive }) }),
  getOrders: (params?: { status?: string; q?: string; page?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qstr = qs.toString();
    return requestJson<{
      orders: Array<{ id: string; orderNumber: string; storeName: string; deliveryArea: string; status: string; totalPaise: number; createdAt: string }>;
      total?: number;
    }>(`/orders/admin${qstr ? `?${qstr}` : ''}`);
  },
  getUsers: () =>
    requestJson<{ users: Array<{ id: string; fullName: string; email: string; role: string; status: string }> }>('/auth/admin/users'),
  updateUserStatus: (userId: string, status: 'ACTIVE' | 'PENDING_APPROVAL' | 'SUSPENDED', reason?: string) =>
    requestJson(`/auth/admin/users/${userId}/status`, { method: 'PATCH', body: JSON.stringify({ status, reason }) }),
  getTickets: () =>
    requestJson<{ tickets: Array<{ id: string; ticketNumber: string; requesterRole: string; subject: string; priority: string; status: string }> }>(
      '/support/admin/tickets',
    ),
  resolveTicket: (ticketId: string, status: 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED', resolutionNote: string) =>
    requestJson(`/support/admin/tickets/${ticketId}`, { method: 'PATCH', body: JSON.stringify({ status, resolutionNote }) }),
  getDisputes: () =>
    requestJson<{
      disputes: Array<{
        id: string;
        disputeNumber: string;
        orderId: string;
        category: string;
        requestedRefundPaise: number;
        approvedRefundPaise: number;
        status: string;
      }>;
    }>('/support/admin/disputes'),
  resolveDispute: (disputeId: string, status: 'RESOLVED_REFUND_APPROVED' | 'REJECTED', approvedRefundPaise: number, resolutionNote: string) =>
    requestJson(`/support/admin/disputes/${disputeId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, approvedRefundPaise, resolutionNote }),
    }),
  getAuthAuditLogs: () =>
    requestJson<{ logs: Array<{ id: string; action: string; actorId?: string; ipAddress?: string; createdAt: string }> }>('/auth/admin/audit-logs'),
};
