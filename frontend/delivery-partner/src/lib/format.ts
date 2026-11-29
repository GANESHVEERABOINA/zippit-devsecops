export function formatInr(paise: number | null | undefined): string {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) return '₹0';
  const rupees = paise / 100;
  return `₹${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(rupees)}`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(d);
}

export function safeText(val: string | number | null | undefined, fallback = '—'): string {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  if (!s || s === 'undefined' || s === 'null' || s === 'NaN') return fallback;
  return s;
}

export function getInitials(name: string | null | undefined, fallback = 'ZP'): string {
  const clean = safeText(name, '');
  if (!clean) return fallback;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ''}${words[words.length - 1]![0] ?? ''}`.toUpperCase();
}

export type SemanticTone = 'success' | 'warning' | 'in_progress' | 'error' | 'neutral' | 'approved';

export interface StatusDisplayMeta {
  label: string;
  tone: SemanticTone;
}

const KNOWN_STATUS_MAP: Record<string, StatusDisplayMeta> = {
  // Orders
  PENDING_STORE_CONFIRMATION: { label: 'Awaiting Confirmation', tone: 'warning' },
  STORE_ACCEPTED: { label: 'Store Accepted', tone: 'approved' },
  PAYMENT_PENDING: { label: 'Payment Pending', tone: 'warning' },
  PAYMENT_FAILED: { label: 'Payment Failed', tone: 'error' },
  CONFIRMED: { label: 'Confirmed', tone: 'approved' },
  PREPARING: { label: 'Preparing Order', tone: 'in_progress' },
  READY_FOR_PICKUP: { label: 'Ready for Pickup', tone: 'in_progress' },
  AWAITING_DELIVERY_PARTNER: { label: 'Finding Rider', tone: 'in_progress' },
  PARTNER_ASSIGNED: { label: 'Rider Assigned', tone: 'in_progress' },
  PICKED_UP: { label: 'Picked Up', tone: 'in_progress' },
  OUT_FOR_DELIVERY: { label: 'Out for Delivery', tone: 'in_progress' },
  DELIVERED: { label: 'Delivered', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'error' },
  REFUND_PENDING: { label: 'Refund Pending', tone: 'warning' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },

  // Delivery Offers & Fleet
  OFFERED: { label: 'New Offer', tone: 'warning' },
  ACCEPTED: { label: 'Accepted', tone: 'approved' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
  ONLINE_AVAILABLE: { label: 'Online • Ready for orders', tone: 'success' },
  ON_DELIVERY: { label: 'Online • On delivery', tone: 'in_progress' },
  OFFLINE: { label: 'Offline', tone: 'neutral' },

  // Approvals & Accounts
  APPROVED: { label: 'Approved', tone: 'approved' },
  ACTIVE: { label: 'Active', tone: 'success' },
  PENDING_APPROVAL: { label: 'Pending Approval', tone: 'warning' },
  SUSPENDED: { label: 'Suspended', tone: 'error' },
  REJECTED: { label: 'Rejected', tone: 'error' },
  VERIFIED: { label: 'Verified', tone: 'approved' },

  // Inventory
  IN_STOCK: { label: 'In Stock', tone: 'success' },
  LOW_STOCK: { label: 'Low Stock', tone: 'warning' },
  OUT_OF_STOCK: { label: 'Out of Stock', tone: 'error' },

  // Store state
  OPEN: { label: 'Open', tone: 'success' },
  CLOSED: { label: 'Closed', tone: 'neutral' },

  // Payments / Settlements / Support
  SUCCEEDED: { label: 'Succeeded', tone: 'success' },
  COMPLETED: { label: 'Settled', tone: 'success' },
  PENDING: { label: 'Pending', tone: 'warning' },
  FAILED: { label: 'Failed', tone: 'error' },
  REVERSED: { label: 'Reversed', tone: 'error' },
  OPEN_TICKET: { label: 'Open', tone: 'warning' },
  IN_PROGRESS: { label: 'In Progress', tone: 'in_progress' },
  UNDER_REVIEW: { label: 'Under Review', tone: 'in_progress' },
  RESOLVED: { label: 'Resolved', tone: 'success' },
  RESOLVED_REFUND_APPROVED: { label: 'Refund Approved', tone: 'success' },

  // Store & Vehicle categories
  SUPERMARKET: { label: 'Supermarket', tone: 'neutral' },
  GROCERY_DAIRY: { label: 'Grocery & Dairy', tone: 'neutral' },
  FRUITS_VEGETABLES: { label: 'Fruits & Vegetables', tone: 'neutral' },
  RESTAURANT: { label: 'Restaurant', tone: 'neutral' },
  MEAT_FISH: { label: 'Meat & Fish', tone: 'neutral' },
  BAKERY_SWEETS: { label: 'Bakery & Sweets', tone: 'neutral' },
  TWO_WHEELER: { label: 'Two-Wheeler', tone: 'neutral' },
  EV_SCOOTER: { label: 'EV Scooter', tone: 'approved' },
  BICYCLE: { label: 'Bicycle', tone: 'neutral' },
};

export function getStatusMeta(rawStatus: string | null | undefined): StatusDisplayMeta {
  if (!rawStatus) return { label: 'Unknown', tone: 'neutral' };
  const key = rawStatus.trim().toUpperCase();
  if (KNOWN_STATUS_MAP[key]) return KNOWN_STATUS_MAP[key]!;
  return {
    label: key
      .toLowerCase()
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' '),
    tone: 'neutral',
  };
}
