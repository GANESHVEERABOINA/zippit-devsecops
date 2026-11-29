import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  History,
  IndianRupee,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Store,
  XCircle,
  Zap,
  ArrowRight,
  Wallet,
  AlertCircle,
} from 'lucide-react';
import {
  getStoreApiBase,
  getStoreToken,
  refreshStoreSession,
  storeApi,
  type InventoryAdjustmentRow,
  type OwnerListing,
  type PartnerStore,
  type SettlementRecord,
  type StoreCategoryType,
  type StoreInventoryRow,
  type StoreOrder,
  type StoreOwnerUser,
} from './lib/api';
import { formatDateTime, formatInr, getInitials, getStatusMeta, safeText } from './lib/format';
import { startAuthenticatedSse, type StreamConnectionState } from './lib/sse';
import {
  Button,
  Card,
  ConfirmationDialog,
  ConnectionIndicator,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  Modal,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  Tabs,
  ToastProvider,
  ToggleSwitch,
  useToast,
  type ColumnDef,
} from './components/ui';

const PAGE_SIZE = 9;

const HYDERABAD_ZONES: Record<string, { lat: number; lng: number; pincode: string }> = {
  Ameerpet: { lat: 17.437, lng: 78.448, pincode: '500016' },
  'SR Nagar': { lat: 17.4446, lng: 78.4455, pincode: '500038' },
  Punjagutta: { lat: 17.4256, lng: 78.4512, pincode: '500082' },
};

const ORDER_FILTER_PILLS: Array<{ id: string; label: string }> = [
  { id: 'ALL', label: 'All Orders' },
  { id: 'PENDING_STORE_CONFIRMATION', label: 'Awaiting Confirm' },
  { id: 'CONFIRMED', label: 'Confirmed' },
  { id: 'PREPARING', label: 'Preparing' },
  { id: 'AWAITING_DELIVERY_PARTNER', label: 'Finding Rider' },
  { id: 'DELIVERED', label: 'Delivered' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

function MerchantDashboard() {
  const { pushToast } = useToast();
  const [user, setUser] = useState<StoreOwnerUser | null>(null);
  const [stores, setStores] = useState<PartnerStore[]>([]);
  const [activeStoreId, setActiveStoreId] = useState('');
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [listings, setListings] = useState<OwnerListing[]>([]);
  const [inventory, setInventory] = useState<StoreInventoryRow[]>([]);
  const [adjustments, setAdjustments] = useState<InventoryAdjustmentRow[]>([]);
  const [settlements, setSettlements] = useState<SettlementRecord[]>([]);
  const [totalNetPaise, setTotalNetPaise] = useState(0);

  const [tab, setTab] = useState<'orders' | 'inventory' | 'settlements'>('orders');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Real-time stream status
  const [streamState, setStreamState] = useState<StreamConnectionState>('connecting');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  // Orders filtering / sorting / pagination
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('ALL');
  const [orderSort, setOrderSort] = useState<'newest' | 'oldest' | 'highest_total'>('newest');
  const [orderPage, setOrderPage] = useState(1);

  // Inventory search & modals
  const [invSearch, setInvSearch] = useState('');
  const [adjustTarget, setAdjustTarget] = useState<OwnerListing | null>(null);
  const [adjustType, setAdjustType] = useState<'RESTOCK' | 'OFFLINE_SALE' | 'PHYSICAL_RECONCILIATION' | 'DAMAGE_WRITE_OFF'>('RESTOCK');
  const [adjustDelta, setAdjustDelta] = useState('10');
  const [adjustReason, setAdjustReason] = useState('Supplier stock delivery');
  const [adjustPriceRs, setAdjustPriceRs] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);

  // Settlements pagination
  const [settlePage, setSettlePage] = useState(1);

  // Modals & Drawers
  const [closeStoreConfirm, setCloseStoreConfirm] = useState(false);
  const [togglingStore, setTogglingStore] = useState(false);
  const [rejectOrderTarget, setRejectOrderTarget] = useState<StoreOrder | null>(null);
  const [rejectReason, setRejectReason] = useState('Item temporarily out of stock on shelf');
  const [detailOrder, setDetailOrder] = useState<StoreOrder | null>(null);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);

  // New store onboarding form
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreType, setNewStoreType] = useState<StoreCategoryType>('GROCERY_DAIRY');
  const [newStoreArea, setNewStoreArea] = useState('Ameerpet');
  const [newStoreAddr, setNewStoreAddr] = useState('');
  const [newOpenTime, setNewOpenTime] = useState('07:00');
  const [newCloseTime, setNewCloseTime] = useState('22:00');
  const [newRadiusKm, setNewRadiusKm] = useState('3');

  const loadOrdersPage = useCallback(
    async (storeId: string) => {
      const ordRes = await storeApi.getStoreOrders({
        storeId: storeId || undefined,
        status: orderStatusFilter === 'ALL' ? undefined : orderStatusFilter,
        q: orderSearch.trim() || undefined,
        sort: orderSort,
        page: orderPage,
        limit: PAGE_SIZE,
      });
      setOrders(ordRes.orders);
      setOrdersTotal(ordRes.total ?? ordRes.orders.length);
      if (ordRes.statusCounts) setStatusCounts(ordRes.statusCounts);
    },
    [orderStatusFilter, orderSearch, orderSort, orderPage],
  );

  const loadPortalData = useCallback(
    async (preferredStoreId?: string) => {
      setLoading(true);
      setError(null);
      try {
        const stRes = await storeApi.getMyStores();
        setStores(stRes.stores);
        const targetId = preferredStoreId || activeStoreId || stRes.stores[0]?.id || '';
        setActiveStoreId(targetId);

        const [lstRes, invRes, setRes] = await Promise.all([
          storeApi.getOwnerListings(targetId || undefined),
          storeApi.getOwnerInventory(targetId || undefined),
          storeApi.getSettlements(),
        ]);
        await loadOrdersPage(targetId);
        setListings(lstRes.listings);
        setInventory(invRes.items);
        setSettlements(setRes.settlements);
        setTotalNetPaise(setRes.totalNetPaise);
        setLastSyncedAt(new Date());
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [activeStoreId, loadOrdersPage],
  );

  useEffect(() => {
    void refreshStoreSession().then((s) => {
      if (s?.user) {
        setUser(s.user);
      }
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadPortalData();
  }, [user, loadPortalData]);

  // Real-time SSE updates for incoming orders & state transitions
  useEffect(() => {
    if (!user) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    void getStoreApiBase().then((baseUrl) => {
      if (cancelled) return;
      unsubscribe = startAuthenticatedSse({
        url: `${baseUrl}/orders/store/stream`,
        getToken: getStoreToken,
        onRefreshToken: async () => (await refreshStoreSession())?.accessToken ?? null,
        onStateChange: (s) => setStreamState(s),
        onEvent: (eventName) => {
          setLastSyncedAt(new Date());
          if (eventName === 'order_update') {
            void loadPortalData(activeStoreId);
          }
        },
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [user, activeStoreId, loadPortalData]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAuthBusy(true);
    try {
      const res = await storeApi.login(email.trim(), password);
      setUser(res.user);
      setPassword('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  }

  async function commitStoreOpenToggle(store: PartnerStore, nextOpen: boolean) {
    const previousStores = stores;
    setTogglingStore(true);
    setStores((prev) => prev.map((s) => (s.id === store.id ? { ...s, isOpen: nextOpen } : s)));
    try {
      const res = await storeApi.updateStore(store.id, { isOpen: nextOpen });
      setStores((prev) => prev.map((s) => (s.id === store.id ? res.store : s)));
      pushToast({
        tone: nextOpen ? 'success' : 'info',
        title: `${store.name} is now ${nextOpen ? 'OPEN' : 'CLOSED'}`,
      });
    } catch (err) {
      // Rollback optimistic change cleanly
      setStores(previousStores);
      pushToast({ tone: 'error', title: 'Could not update store availability', description: (err as Error).message });
    } finally {
      setTogglingStore(false);
    }
  }

  const activeStore = stores.find((s) => s.id === activeStoreId) ?? stores[0] ?? null;

  const invByListing = useMemo(() => {
    const m = new Map<string, StoreInventoryRow>();
    for (const row of inventory) m.set(row.listingId, row);
    return m;
  }, [inventory]);

  const filteredListings = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    if (!q) return listings;
    return listings.filter((l) => `${l.product.name} ${l.product.sku} ${l.product.brand}`.toLowerCase().includes(q));
  }, [listings, invSearch]);

  const settlementColumns: Array<ColumnDef<SettlementRecord>> = useMemo(
    () => [
      { key: 'store', header: 'Store', render: (s) => stores.find((store) => store.id === s.storeId)?.name ?? s.storeId.slice(0, 8) },
      { key: 'order', header: 'Order ID', render: (s) => <span className="font-mono font-semibold text-zp-text">{s.orderId.slice(0, 8).toUpperCase()}</span> },
      { key: 'gross', header: 'Gross Subtotal', render: (s) => formatInr(s.grossSubtotalPaise) },
      {
        key: 'commission',
        header: 'Platform Commission',
        render: (s) => <span className="font-medium text-zp-error-text">-{formatInr(s.commissionPaise)}</span>,
      },
      {
        key: 'net',
        header: 'Net Settlement',
        render: (s) => <span className="font-bold text-zp-success-text">{formatInr(s.netSettlementPaise)}</span>,
      },
      { key: 'settledAt', header: 'Settled At', render: (s) => formatDateTime(s.settledAt) },
      { key: 'status', header: 'Status', render: (s) => <StatusBadge status={s.status} /> },
    ],
    [stores],
  );

  if (!user) {
    return (
      <div className="sp-login">
        <section className="sp-login-brand" aria-label="Zippit merchant introduction">
          <div className="sp-brand"><span className="sp-mark"><Zap size={24} fill="currentColor" aria-hidden="true" /></span><span className="sp-wordmark">zippit</span><small>Store partners</small></div>
          <div className="sp-login-copy">
            <p className="sp-kicker">YOUR STORE. YOUR OPERATIONS.</p>
            <h2>Local business.<br />Connected commerce.</h2>
            <p>Manage incoming orders, physical stock and settlement records from one workspace.</p>
            <div className="sp-login-steps" aria-hidden="true">
              <div><span><Boxes size={27} /></span><strong>Manage stock</strong></div><ArrowRight size={21} />
              <div><span><ClipboardCheck size={27} /></span><strong>Fulfill orders</strong></div><ArrowRight size={21} />
              <div><span><Wallet size={27} /></span><strong>Track payouts</strong></div>
            </div>
          </div>
          <p className="sp-login-foot">Everything at your doorstep.</p>
        </section>
        <div className="sp-login-panel">
          <Card className="sp-login-card space-y-5" padding="lg">
            <div className="sp-login-title"><p className="sp-eyebrow">MERCHANT ACCESS</p><h1>ZIPPIT Store Partner</h1><p>Sign in with your store owner account.</p></div>

          {error && (
            <div role="alert" className="rounded-xl border border-zp-error-border bg-zp-error-bg px-3 py-2 text-xs font-medium text-zp-error-text">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-3.5">
            <Input
              id="st-email"
              label="Store Owner Email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
            />
            <Input
              id="st-pw"
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" size="lg" loading={authBusy} className="w-full">
              Sign In to Store Console
            </Button>
            <p className="sp-note">Partner stores require administrator approval. All settlements in this demonstration are simulated.</p>
          </form>
          </Card>
        </div>
      </div>
    );
  }

  const totalOrderBadgeCount = statusCounts.all ?? ordersTotal;

  return (
    <div className="sp-app">
      <header className="sp-header">
        <div className="sp-header-inner">
          <div className="sp-brand"><span className="sp-mark"><Zap size={23} fill="currentColor" aria-hidden="true" /></span><span className="sp-wordmark">zippit</span><small>Store partner</small></div>
          <div className="sp-header-account"><ConnectionIndicator state={streamState} lastSyncedAt={lastSyncedAt} /><span>{user.fullName}</span>
            <IconButton label="Sign out" size="lg" onClick={async () => {
              await storeApi.logout();
              setUser(null);
              setStores([]);
              setActiveStoreId('');
              setOrders([]);
              setOrdersTotal(0);
              setStatusCounts({});
              setListings([]);
              setInventory([]);
              setAdjustments([]);
              setSettlements([]);
              setTotalNetPaise(0);
              setDetailOrder(null);
              setRejectOrderTarget(null);
              setAdjustTarget(null);
              setHistoryOpen(false);
              setRegisterModalOpen(false);
              setCloseStoreConfirm(false);
              setError(null);
              setTab('orders');
            }}><LogOut size={18} aria-hidden="true" /></IconButton>
          </div>
        </div>
      </header>
      <main className="sp-main">
        <div className="sp-page-title"><div><p className="sp-eyebrow">MERCHANT WORKSPACE</p><h1>Store operations</h1><p>Manage your store, fulfill orders and keep inventory accurate.</p></div><span className="sp-demo">Demo marketplace</span></div>
        <div className="sp-store-bar">
          <div className="flex items-center gap-3 min-w-0">
            <span className="sp-store-avatar">
              {getInitials(activeStore?.name ?? user.fullName, 'ZM')}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="sp-store-name">
                  {activeStore ? activeStore.name : 'Store Onboarding'}
                </p>
                {activeStore && <StatusBadge status={activeStore.approvalStatus} />}
                {activeStore && (
                  <StatusBadge status={activeStore.storeType} label={getStatusMeta(activeStore.storeType).label} showIcon={false} />
                )}
              </div>
              {activeStore ? (
                <p className="mt-0.5 truncate text-xs text-zp-text-secondary">
                  {safeText(activeStore.area)} • {safeText(activeStore.openingTime)}–{safeText(activeStore.closingTime)} •{' '}
                  {(activeStore.serviceRadiusMeters / 1000).toFixed(1)} km radius
                </p>
              ) : (
                <p className="mt-0.5 truncate text-xs text-zp-text-secondary">{user.email}</p>
              )}
            </div>
          </div>

          <div className="sp-store-actions">
            {stores.length > 1 && (
              <Select
                aria-label="Select store location"
                value={activeStoreId}
                onChange={(e) => {
                  const id = e.target.value;
                  setActiveStoreId(id);
                  setOrderPage(1);
                  setOrders([]);
                  setOrdersTotal(0);
                  setStatusCounts({});
                  setListings([]);
                  setInventory([]);
                  setAdjustments([]);
                  setHistoryOpen(false);
                  setDetailOrder(null);
                  setRejectOrderTarget(null);
                  setAdjustTarget(null);
                }}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.area})
                  </option>
                ))}
              </Select>
            )}

            {activeStore && (
              <div className="rounded-lg border border-zp-border bg-zp-bg px-3 py-1.5">
                <ToggleSwitch
                  checked={activeStore.isOpen}
                  loading={togglingStore}
                  disabled={activeStore.approvalStatus !== 'APPROVED'}
                  label={activeStore.isOpen ? 'Store Open' : 'Store Closed'}
                  onChange={(nextOpen) => {
                    if (!nextOpen) {
                      setCloseStoreConfirm(true);
                    } else {
                      void commitStoreOpenToggle(activeStore, true);
                    }
                  }}
                />
              </div>
            )}

            <Button
              variant="outline"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setRegisterModalOpen(true)}
            >
              Register New Store
            </Button>

            <IconButton
              label="Refresh data"
              variant="default"
              size="md"
              onClick={() => void loadPortalData(activeStoreId)}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </IconButton>

          </div>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadPortalData(activeStoreId)} />}
        {activeStore && (
          <section className="sp-summary" aria-label="Store operational summary">
            <div className="sp-stat"><span className="sp-stat-icon"><ClipboardCheck size={19} aria-hidden="true" /></span><div><p>Awaiting stock confirmation</p><strong>{statusCounts.PENDING_STORE_CONFIRMATION ?? '—'}</strong><small>Selected store</small></div></div>
            <div className="sp-stat"><span className="sp-stat-icon"><Boxes size={19} aria-hidden="true" /></span><div><p>Product listings</p><strong>{loading ? '—' : listings.length}</strong><small>Selected store</small></div></div>
            <div className="sp-stat"><span className="sp-stat-icon sp-stat-warning"><AlertCircle size={19} aria-hidden="true" /></span><div><p>Low or out of stock</p><strong>{loading ? '—' : inventory.filter((row) => row.availableQty <= row.lowStockThreshold).length}</strong><small>Recorded inventory rows</small></div></div>
            <div className="sp-stat sp-stat-money"><span className="sp-stat-icon"><Wallet size={19} aria-hidden="true" /></span><div><p>Recorded net settlement</p><strong>{loading ? '—' : formatInr(totalNetPaise)}</strong><small>All your stores · simulated</small></div></div>
          </section>
        )}
        <div className="sp-workspace">

        <aside className="sp-sidebar" aria-label="Merchant navigation">
          <p className="sp-eyebrow sp-nav-caption">WORKSPACE</p>
          <Tabs
            className="sp-tabs"
            ariaLabel="Merchant console sections"
            value={tab}
            onChange={(next) => setTab(next)}
            items={[
              { id: 'orders', label: 'Order Fulfillment', count: totalOrderBadgeCount, icon: <ClipboardCheck className="h-3.5 w-3.5" /> },
              {
                id: 'inventory',
                label: 'Inventory & Offline Sales',
                count: listings.length,
                icon: <Boxes className="h-3.5 w-3.5" />,
              },
              {
                id: 'settlements',
                label: 'Settlements',
                icon: <IndianRupee className="h-3.5 w-3.5" />,
              },
            ]}
          />

          {tab === 'inventory' && activeStore && (
            <Button
              variant="outline"
              size="sm"
              leftIcon={<History className="h-3.5 w-3.5" />}
              onClick={async () => {
                const res = await storeApi.getStoreAdjustments(activeStore.id);
                setAdjustments(res.adjustments);
                setHistoryOpen(true);
              }}
            >
              Adjustment History
            </Button>
          )}
        </aside>
        <div className="sp-content">

        {/* Order fulfillment */}
        {tab === 'orders' && (
          <section aria-label="Order fulfillment queue" className="space-y-4">
            <div className="sp-section-title"><div><h2>Order fulfillment</h2><p>Confirm physical stock, prepare orders and hand off packed items.</p></div><span className="sp-section-count">{ordersTotal} matching</span></div>
            <Card padding="sm" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex-1 min-w-[min(220px,100%)]">
                  <SearchInput
                    aria-label="Search store orders"
                    placeholder="Search order #, neighborhood, or item..."
                    value={orderSearch}
                    onClear={() => {
                      setOrderSearch('');
                      setOrderPage(1);
                    }}
                    onChange={(e) => {
                      setOrderSearch(e.target.value);
                      setOrderPage(1);
                    }}
                  />
                </div>
                <Select
                  aria-label="Sort orders"
                  value={orderSort}
                  onChange={(e) => {
                    setOrderSort(e.target.value as typeof orderSort);
                    setOrderPage(1);
                  }}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="highest_total">Highest Value</option>
                </Select>
              </div>

              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {ORDER_FILTER_PILLS.map((pill) => {
                  const active = orderStatusFilter === pill.id;
                  const count = pill.id === 'ALL' ? statusCounts.all : statusCounts[pill.id];
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => {
                        setOrderStatusFilter(pill.id);
                        setOrderPage(1);
                      }}
                      aria-pressed={active}
                      className={`shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-zp-primary bg-zp-primary text-white'
                          : 'border-zp-border bg-zp-bg text-zp-text-secondary hover:text-zp-text'
                      }`}
                    >
                      {pill.label}
                      {typeof count === 'number' ? ` (${count})` : ''}
                    </button>
                  );
                })}
              </div>
            </Card>

            {orders.length === 0 ? (
              <EmptyState
                icon={<ClipboardCheck className="h-5 w-5" />}
                title={loading ? "Loading orders…" : "No matching orders"}
                description={loading ? "Retrieving the latest store orders." : "Orders placed for your selected store appear here when available."}
              />
            ) : (
              <>
                <div className="sp-order-grid">
                  {orders.map((ord) => {
                    const summaryItems = ord.items.slice(0, 2);
                    const remainingItems = Math.max(0, ord.items.length - 2);
                    return (
                      <Card key={ord.id} padding="md" className={'sp-order-card flex flex-col justify-between space-y-3' + (ord.status === 'PENDING_STORE_CONFIRMATION' ? ' sp-order-pending' : '')}>
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="sp-order-number">#{ord.orderNumber}</p>
                              <p className="flex items-center gap-1 text-xs text-zp-text-secondary">
                                <Clock className="h-3 w-3" /> {formatDateTime(ord.createdAt)}
                              </p>
                            </div>
                            <StatusBadge status={ord.status} />
                          </div>

                          <div className="sp-order-items space-y-2">
                            <p className="flex items-center gap-1 font-medium text-zp-text">
                              <MapPin className="h-3.5 w-3.5 text-zp-primary" /> {ord.deliveryArea}
                            </p>
                            <p className="text-zp-text-secondary">Items to fulfill</p>
                            <ul className="sp-item-list">{summaryItems.map((i) => <li key={i.id}><span>{i.productName}</span><strong>×{i.quantity}</strong></li>)}</ul>
                            {remainingItems > 0 && <p className="text-zp-text-secondary">+ {remainingItems} more</p>}
                          </div>
                        </div>

                        <div className="space-y-2.5 border-t border-zp-border pt-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zp-text-secondary">Store Subtotal</span>
                            <span className="text-sm font-bold text-zp-text">{formatInr(ord.subtotalPaise)}</span>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            {ord.status === 'PENDING_STORE_CONFIRMATION' && (
                              <>
                                <Button
                                  size="xs"
                                  className="flex-1"
                                  leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                                  onClick={async () => {
                                    await storeApi.confirmOrder(ord.id);
                                    pushToast({ tone: 'success', title: `Stock confirmed for #${ord.orderNumber}` });
                                    await loadPortalData(activeStoreId);
                                  }}
                                >
                                  Confirm Stock
                                </Button>
                                <Button
                                  variant="danger"
                                  size="xs"
                                  leftIcon={<XCircle className="h-3.5 w-3.5" />}
                                  onClick={() => setRejectOrderTarget(ord)}
                                >
                                  Reject
                                </Button>
                              </>
                            )}
                            {ord.status === 'CONFIRMED' && (
                              <Button
                                size="xs"
                                className="flex-1"
                                onClick={async () => {
                                  await storeApi.advanceFulfillment(ord.id, 'PREPARING');
                                  pushToast({ tone: 'info', title: `Preparing #${ord.orderNumber}` });
                                  await loadPortalData(activeStoreId);
                                }}
                              >
                                Start Preparing
                              </Button>
                            )}
                            {ord.status === 'PREPARING' && (
                              <Button
                                variant="success"
                                size="xs"
                                className="flex-1"
                                onClick={async () => {
                                  await storeApi.advanceFulfillment(ord.id, 'READY_FOR_PICKUP');
                                  pushToast({ tone: 'success', title: `Ready for rider pickup: #${ord.orderNumber}` });
                                  await loadPortalData(activeStoreId);
                                }}
                              >
                                Mark Packed & Ready
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="xs"
                              leftIcon={<Eye className="h-3.5 w-3.5" />}
                              onClick={() => setDetailOrder(ord)}
                            >
                              Details
                            </Button>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>

                <Card padding="none">
                  <Pagination
                    page={orderPage}
                    pageSize={PAGE_SIZE}
                    total={ordersTotal}
                    onPageChange={(p) => setOrderPage(p)}
                  />
                </Card>
              </>
            )}
          </section>
        )}

        {/* Tab 2: Physical Inventory & Offline Sales */}
        {tab === 'inventory' && (
          <section aria-label="Physical inventory" className="space-y-4">
            <div className="sp-section-title"><div><h2>Inventory & offline sales</h2><p>Keep shelf stock, reserved units and selling prices in sync.</p></div><span className="sp-section-count">{filteredListings.length} listings</span></div>
            <Card padding="sm">
              <SearchInput
                aria-label="Filter inventory SKUs"
                placeholder="Search SKU, product name, or brand..."
                value={invSearch}
                onClear={() => setInvSearch('')}
                onChange={(e) => setInvSearch(e.target.value)}
              />
            </Card>

            <DataTable
              rows={filteredListings}
              rowKey={(l) => l.id}
              emptyTitle="No store listings matched"
              columns={[
                {
                  key: 'product',
                  header: 'Product SKU',
                  render: (lst) => (
                    <div>
                      <p className="font-bold text-zp-text">{lst.product.name}</p>
                      <p className="text-[11px] text-zp-text-secondary">
                        {lst.product.sku} • {lst.product.unitLabel}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'price',
                  header: 'Selling Price',
                  render: (lst) => <span className="font-bold text-zp-text">{formatInr(lst.pricePaise)}</span>,
                },
                {
                  key: 'onHand',
                  header: 'On Hand',
                  render: (lst) => invByListing.get(lst.id)?.onHandQty ?? "—",
                },
                {
                  key: 'reserved',
                  header: 'Reserved',
                  render: (lst) => <span className="font-semibold text-zp-warning-text">{invByListing.get(lst.id)?.reservedQty ?? "—"}</span>,
                },
                {
                  key: 'available',
                  header: 'Status & Available',
                  render: (lst) => {
                    const inv = invByListing.get(lst.id);
                    if (!inv) return <span className="text-sm text-zp-text-secondary">Not recorded</span>;
                    const avail = inv.availableQty;
                    const status =
                      inv?.availabilityStatus ??
                      (avail <= 0 ? 'OUT_OF_STOCK' : avail <= (inv?.lowStockThreshold ?? 5) ? 'LOW_STOCK' : 'IN_STOCK');
                    return (
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-zp-text">{avail}</span>
                        <StatusBadge status={status} />
                      </div>
                    );
                  },
                },
                {
                  key: 'actions',
                  header: 'Operations',
                  render: (lst) => (
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={async () => {
                          try {
                            await storeApi.adjustInventory(lst.id, {
                              type: 'OFFLINE_SALE',
                              quantityDelta: -1,
                              reason: 'Walk-in counter sale',
                            });
                            await loadPortalData(activeStoreId);
                          } catch (err) {
                            pushToast({ tone: 'error', title: (err as Error).message });
                          }
                        }}
                      >
                        -1 Offline
                      </Button>
                      <Button
                        size="xs"
                        onClick={async () => {
                          await storeApi.adjustInventory(lst.id, {
                            type: 'RESTOCK',
                            quantityDelta: 10,
                            reason: 'Supplier restock',
                          });
                          await loadPortalData(activeStoreId);
                        }}
                      >
                        +10 Restock
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        leftIcon={<SlidersHorizontal className="h-3 w-3" />}
                        onClick={() => {
                          setAdjustTarget(lst);
                          setAdjustPriceRs((lst.pricePaise / 100).toFixed(2));
                          setAdjustType('PHYSICAL_RECONCILIATION');
                          setAdjustDelta('0');
                          setAdjustReason('Physical audit adjustment');
                        }}
                      >
                        Edit / Audit
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </section>
        )}

        {/* Tab 3: Settlements */}
        {tab === 'settlements' && (
          <section aria-label="Settlements ledger" className="space-y-4">
            <div className="sp-section-title"><div><h2>Settlements</h2><p>Owner-wide financial records across your stores. All amounts are simulated.</p></div></div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Card>
                <p className="text-xs font-semibold text-zp-text-secondary">Settlement Records</p>
                <p className="mt-1 text-2xl font-extrabold text-zp-text">{settlements.length}</p>
              </Card>
              <Card>
                <p className="text-xs font-semibold text-zp-text-secondary">Total Commission Deducted</p>
                <p className="mt-1 text-2xl font-extrabold text-zp-error-text">
                  {formatInr(settlements.reduce((s, x) => s + x.commissionPaise, 0))}
                </p>
              </Card>
              <Card>
                <p className="text-xs font-semibold text-zp-text-secondary">Net Owner Payout (demo)</p>
                <p className="mt-1 text-2xl font-extrabold text-zp-success-text">{formatInr(totalNetPaise)}</p>
              </Card>
            </div>

            <DataTable
              rows={settlements.slice((settlePage - 1) * 15, settlePage * 15)}
              columns={settlementColumns}
              rowKey={(s) => s.id}
              emptyTitle="No settled orders yet"
              emptyDescription="Settlements appear once orders are delivered to customers."
              pagination={{
                page: settlePage,
                pageSize: 15,
                total: settlements.length,
                onPageChange: setSettlePage,
              }}
            />
          </section>
        )}
        </div>
        </div>
      </main>
      <footer className="sp-footer"><span><strong>Zippit</strong> · Store partner workspace</span><span>Hyderabad · Simulated settlements</span></footer>

      {/* Confirm before closing store */}
      <ConfirmationDialog
        open={closeStoreConfirm}
        onClose={() => setCloseStoreConfirm(false)}
        variant="danger"
        title={`Close ${activeStore?.name ?? 'Store'}?`}
        description="Closing your store immediately pauses new incoming customer orders. Active orders already confirmed remain unaffected."
        confirmLabel="Pause Store Orders"
        loading={togglingStore}
        onConfirm={async () => {
          setCloseStoreConfirm(false);
          if (activeStore) await commitStoreOpenToggle(activeStore, false);
        }}
      />

      {/* Reject order with required reason */}
      <Modal
        open={Boolean(rejectOrderTarget)}
        onClose={() => setRejectOrderTarget(null)}
        title={rejectOrderTarget ? `Reject Order #${rejectOrderTarget.orderNumber}` : 'Reject Order'}
        size="sm"
      >
        {rejectOrderTarget && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await storeApi.rejectOrder(rejectOrderTarget.id, rejectReason.trim() || 'Shelf stock unavailable');
              setRejectOrderTarget(null);
              pushToast({ tone: 'info', title: 'Order rejected and reserved stock released' });
              await loadPortalData(activeStoreId);
            }}
            className="space-y-3"
          >
            <Input
              label="Rejection Reason (shared with customer)"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              minLength={3}
              required
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRejectOrderTarget(null)}>Cancel</Button>
              <Button type="submit" variant="danger" size="sm">Confirm Rejection</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Order Details Slide-over Drawer */}
      <Drawer
        open={Boolean(detailOrder)}
        onClose={() => setDetailOrder(null)}
        title={detailOrder ? `Order #${detailOrder.orderNumber}` : 'Order Details'}
        subtitle={detailOrder ? `${detailOrder.deliveryArea} • ${formatDateTime(detailOrder.createdAt)}` : undefined}
      >
        {detailOrder && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zp-text-secondary">Order Status</span>
              <StatusBadge status={detailOrder.status} />
            </div>

            <Card padding="sm" className="space-y-2 text-xs">
              <p className="font-bold text-zp-text">Delivery Destination</p>
              <p className="text-zp-text-secondary">
                {safeText(detailOrder.deliveryArea)}
              </p>
            </Card>

            <Card padding="sm" className="space-y-2">
              <p className="text-xs font-bold text-zp-text">Items Breakdown</p>
              <div className="divide-y divide-zp-border text-xs">
                {detailOrder.items.map((it) => (
                  <div key={it.id} className="flex justify-between py-2">
                    <span>
                      <strong>{it.quantity}×</strong> {it.productName} <span className="text-zp-text-secondary">({it.unitLabel})</span>
                    </span>
                    <span className="font-semibold text-zp-text">{formatInr(it.lineTotalPaise)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between border-t border-zp-border pt-2 text-sm font-bold text-zp-text">
                <span>Subtotal</span>
                <span>{formatInr(detailOrder.subtotalPaise)}</span>
              </div>
            </Card>

            {detailOrder.history && detailOrder.history.length > 0 && (
              <Card padding="sm" className="space-y-2">
                <p className="text-xs font-bold text-zp-text">State Timeline</p>
                <div className="space-y-2">
                  {detailOrder.history.map((h) => (
                    <div key={h.id} className="flex items-start justify-between gap-2 text-xs border-b border-zp-border pb-1.5 last:border-0">
                      <div>
                        <StatusBadge status={h.toStatus} showIcon={false} />
                        {h.note && <p className="mt-1 text-[11px] text-zp-text-secondary">{h.note}</p>}
                      </div>
                      <span className="text-[10px] text-zp-text-secondary">{formatDateTime(h.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        )}
      </Drawer>

      {/* Edit Price & Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={adjustTarget ? adjustTarget.product.name : 'Adjust Listing & Stock'}
        size="sm"
      >
        {adjustTarget && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const pricePaise = Math.round(Number(adjustPriceRs) * 100);
              if (pricePaise >= 100 && pricePaise !== adjustTarget.pricePaise) {
                await storeApi.updateListingPrice(adjustTarget.id, pricePaise, adjustTarget.isListed);
              }
              const delta = Number(adjustDelta);
              if (delta !== 0) {
                await storeApi.adjustInventory(adjustTarget.id, {
                  type: adjustType,
                  quantityDelta: delta,
                  reason: adjustReason,
                });
              }
              setAdjustTarget(null);
              pushToast({ tone: 'success', title: 'Inventory & price updated' });
              await loadPortalData(activeStoreId);
            }}
            className="space-y-3"
          >
            <Input
              label="Selling Price (INR ₹)"
              type="number"
              min={1}
              step={0.01}
              required
              value={adjustPriceRs}
              onChange={(e) => setAdjustPriceRs(e.target.value)}
            />
            <Select
              label="Adjustment Type"
              value={adjustType}
              onChange={(e) => setAdjustType(e.target.value as typeof adjustType)}
            >
              <option value="RESTOCK">Supplier Restock (+)</option>
              <option value="OFFLINE_SALE">Offline Counter Sale (-)</option>
              <option value="PHYSICAL_RECONCILIATION">Physical Audit Reconciliation (+/-)</option>
              <option value="DAMAGE_WRITE_OFF">Damaged / Expired Write-off (-)</option>
            </Select>
            <Input
              label="Quantity Delta (0 = price change only)"
              type="number"
              step={1}
              required
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(e.target.value)}
            />
            <Input label="Audit Reason" value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} required />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setAdjustTarget(null)}>Cancel</Button>
              <Button type="submit" size="sm">Apply Changes</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Inventory Adjustment Audit History Drawer */}
      <Drawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Inventory Adjustment History"
        subtitle={activeStore?.name}
      >
        {adjustments.length === 0 ? (
          <EmptyState title="No adjustments logged yet" />
        ) : (
          <div className="space-y-2.5">
            {adjustments.map((a) => (
              <Card key={a.id} padding="sm" className="text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <StatusBadge status={a.adjustmentType} showIcon={false} />
                  <span className={`font-bold ${a.quantityDelta >= 0 ? 'text-zp-success-text' : 'text-zp-error-text'}`}>
                    {a.quantityDelta >= 0 ? `+${a.quantityDelta}` : a.quantityDelta} units (On hand: {a.onHandAfter})
                  </span>
                </div>
                <p className="text-zp-text">{a.reason}</p>
                <p className="text-[11px] text-zp-text-secondary">{formatDateTime(a.createdAt)}</p>
              </Card>
            ))}
          </div>
        )}
      </Drawer>

      {/* Register New Store Modal (triggered from header action rather than primary nav tab) */}
      <Modal
        open={registerModalOpen}
        onClose={() => setRegisterModalOpen(false)}
        title="Register New Partner Store"
        subtitle="Submit a demonstration Hyderabad branch for administrator approval"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const zone = HYDERABAD_ZONES[newStoreArea] ?? HYDERABAD_ZONES.Ameerpet!;
            await storeApi.registerStore({
              name: newStoreName.trim(),
              storeType: newStoreType,
              description: `${newStoreName.trim()} neighborhood partner store in ${newStoreArea}`,
              area: newStoreArea,
              city: 'Hyderabad',
              addressLine: newStoreAddr.trim(),
              pincode: zone.pincode,
              latitude: zone.lat,
              longitude: zone.lng,
              openingTime: newOpenTime,
              closingTime: newCloseTime,
              serviceRadiusMeters: Math.max(1000, Math.min(25000, Number(newRadiusKm) * 1000)),
            });
            setRegisterModalOpen(false);
            setNewStoreName('');
            setNewStoreAddr('');
            pushToast({ tone: 'success', title: 'Store application submitted for Admin approval' });
            await loadPortalData();
          }}
          className="space-y-3"
        >
          <Input label="Store Name" value={newStoreName} onChange={(e) => setNewStoreName(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <Select label="Store Category" value={newStoreType} onChange={(e) => setNewStoreType(e.target.value as StoreCategoryType)}>
              <option value="SUPERMARKET">Supermarket</option>
              <option value="GROCERY_DAIRY">Grocery & Dairy</option>
              <option value="FRUITS_VEGETABLES">Fruits & Vegetables</option>
              <option value="RESTAURANT">Restaurant</option>
              <option value="MEAT_FISH">Meat & Fish</option>
              <option value="BAKERY_SWEETS">Bakery & Sweets</option>
            </Select>
            <Select label="Hyderabad Zone" value={newStoreArea} onChange={(e) => setNewStoreArea(e.target.value)}>
              <option value="Ameerpet">Ameerpet</option>
              <option value="SR Nagar">SR Nagar</option>
              <option value="Punjagutta">Punjagutta</option>
            </Select>
          </div>
          <Input label="Shop Street Address" value={newStoreAddr} onChange={(e) => setNewStoreAddr(e.target.value)} minLength={5} required />
          <div className="grid grid-cols-3 gap-2">
            <Input label="Opens" type="time" value={newOpenTime} onChange={(e) => setNewOpenTime(e.target.value)} pattern="\d{2}:\d{2}" required />
            <Input label="Closes" type="time" value={newCloseTime} onChange={(e) => setNewCloseTime(e.target.value)} pattern="\d{2}:\d{2}" required />
            <Input label="Radius (km)" type="number" min={1} max={25} value={newRadiusKm} onChange={(e) => setNewRadiusKm(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setRegisterModalOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm">Submit Application</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <MerchantDashboard />
    </ToastProvider>
  );
}

export default App;
