import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Navigation, ShoppingBag, Star } from 'lucide-react';
import {
  ApiError,
  api,
  getAccessToken,
  getApiBaseUrl,
  refreshSession,
  type AuthUser,
  type CartState,
  type Category,
  type CustomerAddress,
  type FeePolicy,
  type ListingItem,
  type NearbyStore,
  type NotificationItem,
  type OrderRecord,
  type StockAvailability,
} from './lib/api';
import { formatDateTime, formatInr } from './lib/format';
import { startAuthenticatedSse, type StreamConnectionState } from './lib/sse';
import { CartAndCheckoutDrawer } from './components/CartAndCheckoutDrawer';
import { AccountMenuDrawer } from './components/AccountMenuDrawer';
import { Storefront, StorefrontHeader } from './components/Storefront';
import {
  Button,
  Card,
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  StatusBadge,
  ToastProvider,
  useToast,
} from './components/ui';

const HYDERABAD_ZONES = [
  { label: 'Home', area: 'Ameerpet', addressLine: 'Maitrivanam Main Road, Ameerpet, Hyderabad', lat: 17.4375, lng: 78.4483 },
  { label: 'Work', area: 'SR Nagar', addressLine: 'Community Hall Lane, SR Nagar, Hyderabad', lat: 17.4446, lng: 78.4455 },
  { label: 'Central', area: 'Punjagutta', addressLine: 'Somajiguda Circle, Punjagutta, Hyderabad', lat: 17.4256, lng: 78.4512 },
];

function CustomerMarketplace() {
  const { pushToast } = useToast();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [zoneIdx, setZoneIdx] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [nearbyStores, setNearbyStores] = useState<NearbyStore[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');
  const [selectedCategorySlug, setSelectedCategorySlug] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [listings, setListings] = useState<ListingItem[]>([]);
  const [allKnownListings, setAllKnownListings] = useState<Record<string, ListingItem>>({});
  const [stockByListing, setStockByListing] = useState<Record<string, StockAvailability>>({});
  const [cart, setCart] = useState<CartState>({ storeId: null, items: [] });
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [feePolicy, setFeePolicy] = useState<FeePolicy>({
    deliveryChargePaise: 3000,
    freeDeliveryThresholdPaise: 59900,
    platformFeePaise: 500,
    storeCommissionBps: 1000,
  });
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const [loadedAreaKey, setLoadedAreaKey] = useState('');
  const [catalogResolvedKey, setCatalogResolvedKey] = useState('');
  const [cartBusy, setCartBusy] = useState(false);
  const cartMutation = useRef(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [cartOpen, setCartOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeView, setActiveView] = useState<'shop' | 'orders' | 'notifications' | 'support' | 'about' | 'terms'>('shop');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [storeConflictPrompt, setStoreConflictPrompt] = useState<{ listing: ListingItem } | null>(null);
  const [compareModal, setCompareModal] = useState<{
    primary: ListingItem;
    alternatives: ListingItem[];
    availById: Record<string, StockAvailability>;
  } | null>(null);
  const [trackingModal, setTrackingModal] = useState<{
    orderNumber: string;
    tracking: Awaited<ReturnType<typeof api.getOrderTracking>>['tracking'];
  } | null>(null);
  const [cancelTargetOrder, setCancelTargetOrder] = useState<OrderRecord | null>(null);
  const [feedbackOrder, setFeedbackOrder] = useState<OrderRecord | null>(null);
  const [storeRating, setStoreRating] = useState(5);
  const [deliveryRating, setDeliveryRating] = useState(5);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDesc, setTicketDesc] = useState('');
  const [tickets, setTickets] = useState<Array<{ id: string; ticketNumber: string; subject: string; status: string; resolutionNote: string | null }>>([]);

  const [streamState, setStreamState] = useState<StreamConnectionState>('connecting');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedArea = HYDERABAD_ZONES[zoneIdx] ?? HYDERABAD_ZONES[0]!;
  const areaKey = JSON.stringify([selectedArea.lat, selectedArea.lng, retryVersion]);
  const areaReady = loadedAreaKey === areaKey;
  const catalogKey = JSON.stringify([areaKey, selectedStoreId, selectedCategorySlug, debouncedSearch]);

  // Global "/" search shortcut (when focus is outside inputs/textareas)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.matches('[contenteditable="true"]') || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      searchInputRef.current?.focus();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Debounce catalog search query (250ms)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const refreshUserData = useCallback(async (loggedInUser: AuthUser | null) => {
    if (!loggedInUser) {
      setCart({ storeId: null, items: [] });
      setAddresses([]);
      setOrders([]);
      setNotifications([]);
      return;
    }
    const [cartRes, addrRes, ordRes, notifRes] = await Promise.allSettled([
      api.getCart(),
      api.getAddresses(),
      api.listOrders(),
      api.getNotifications(),
    ]);
    if (cartRes.status === 'fulfilled') setCart(cartRes.value.cart);
    if (addrRes.status === 'fulfilled') setAddresses(addrRes.value.addresses);
    if (ordRes.status === 'fulfilled') setOrders(ordRes.value.orders);
    if (notifRes.status === 'fulfilled') setNotifications(notifRes.value.notifications);
    setLastSyncedAt(new Date());
  }, []);

  useEffect(() => {
    let active = true;
    async function boot() {
      setLoading(true);
      try {
        const [session, catRes, policyRes] = await Promise.all([
          refreshSession(),
          api.getCategories(),
          api.getFeePolicy().catch(() => ({
            policy: { deliveryChargePaise: 3000, freeDeliveryThresholdPaise: 59900, platformFeePaise: 500, storeCommissionBps: 1000 },
          })),
        ]);
        if (!active) return;
        setCategories(catRes.categories);
        setFeePolicy(policyRes.policy);
        if (session?.user) {
          setUser(session.user);
          await refreshUserData(session.user);
        }
      } catch (err) {
        if (active) setErrorBanner((err as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void boot();
    return () => {
      active = false;
    };
  }, [refreshUserData, retryVersion]);

  // Authenticated real-time SSE updates for customer order tracking & notifications
  useEffect(() => {
    if (!user) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    void getApiBaseUrl().then((baseUrl) => {
      if (cancelled) return;
      unsubscribe = startAuthenticatedSse({
        url: `${baseUrl}/orders/stream`,
        getToken: getAccessToken,
        onRefreshToken: async () => (await refreshSession())?.accessToken ?? null,
        onStateChange: (s) => setStreamState(s),
        onEvent: (eventName) => {
          setLastSyncedAt(new Date());
          if (eventName === 'order_update') {
            void api.listOrders().then((r) => setOrders(r.orders)).catch(() => {});
            void api.getNotifications().then((r) => setNotifications(r.notifications)).catch(() => {});
          }
        },
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [user]);

  useEffect(() => {
    let active = true;
    async function loadAreaStores() {
      try {
        const res = await api.getNearbyStores(selectedArea.lat, selectedArea.lng);
        if (!active) return;
        setNearbyStores(res.stores);
        setLoadedAreaKey(areaKey);
        setSelectedStoreId((prev) => (prev && !res.stores.some((s) => s.id === prev) ? '' : prev));
      } catch (err) {
        if (active) { setNearbyStores([]); setLoadedAreaKey(areaKey); setErrorBanner((err as Error).message); }
      }
    }
    void loadAreaStores();
    return () => {
      active = false;
    };
  }, [selectedArea.lat, selectedArea.lng, areaKey]);

  useEffect(() => {
    let active = true;
    if (!areaReady) return;
    async function loadCatalog() {
      setCatalogLoading(true);
      setListings([]);
      try {
        const storeIds = nearbyStores.filter((s) => !selectedStoreId || s.id === selectedStoreId).map((s) => s.id);
        if (storeIds.length === 0) return;
        const res = await api.getListings({
          category: selectedCategorySlug || undefined,
          storeId: selectedStoreId || undefined,
          storeIds: !selectedStoreId && storeIds.length > 0 ? storeIds : undefined,
          q: debouncedSearch || undefined,
          limit: 60,
        });
        if (!active) return;
        const eligibleItems = res.items.filter((item) => storeIds.includes(item.storeId) && item.isListed);
        setListings(eligibleItems);
        setAllKnownListings((prev) => {
          const next = { ...prev };
          for (const item of eligibleItems) next[item.id] = item;
          return next;
        });
        setStockByListing((prev) => {
          const next = { ...prev };
          for (const item of eligibleItems) delete next[item.id];
          return next;
        });
        if (eligibleItems.length === 0) return;
        const av = await api.getAvailability(eligibleItems.map((i) => i.id));
        if (!active) return;
        const map: Record<string, StockAvailability> = {};
        for (const s of av.items) map[s.listingId] = s;
        setStockByListing((prev) => ({ ...prev, ...map }));
      } catch (err) {
        if (active) setErrorBanner((err as Error).message);
      } finally {
        if (active) { setCatalogLoading(false); setCatalogResolvedKey(catalogKey); }
      }
    }
    void loadCatalog();
    return () => {
      active = false;
    };
  }, [areaReady, catalogKey, nearbyStores, selectedStoreId, selectedCategorySlug, debouncedSearch]);

  const storeById = useMemo(() => {
    const map: Record<string, NearbyStore> = {};
    for (const st of nearbyStores) map[st.id] = st;
    return map;
  }, [nearbyStores]);

  const cartQtyByListing = useMemo(() => {
    const map: Record<string, number> = {};
    for (const i of cart.items) map[i.listingId] = i.quantity;
    return map;
  }, [cart.items]);

  const totalCartCount = useMemo(() => cart.items.reduce((s, i) => s + i.quantity, 0), [cart.items]);
  const cartSubtotalPaise = useMemo(
    () =>
      cart.items.reduce((sum, item) => {
        const listing = allKnownListings[item.listingId];
        return sum + (listing ? listing.pricePaise * item.quantity : 0);
      }, 0),
    [cart.items, allKnownListings],
  );

  const unreadNotifications = useMemo(() => notifications.filter((n) => n.status !== 'READ').length, [notifications]);

  async function handleAddToCart(listing: ListingItem, replaceStore = false) {
    if (!user) {
      setMenuOpen(true);
      return;
    }
    const storeClosed = !areaReady || storeById[listing.storeId]?.isOpen !== true;
    if (storeClosed) {
      pushToast({ tone: 'warning', title: `${listing.storeName} is currently closed` });
      return;
    }
    const stock = stockByListing[listing.id];
    if (!stock || stock.stockStatus === 'OUT_OF_STOCK' || stock.availableQty <= 0) {
      pushToast({ tone: 'warning', title: 'Stock is unavailable or has not been confirmed' });
      return;
    }

    if (cartMutation.current) return;
    cartMutation.current = true;
    setCartBusy(true);
    const previousCart = cart;
    setErrorBanner(null);

    // Optimistic insert when adding to empty/same-store basket
    if (replaceStore || !cart.storeId || cart.storeId === listing.storeId) {
      setCart((prev) => {
        const baseItems = replaceStore ? [] : prev.items;
        const idx = baseItems.findIndex((x) => x.listingId === listing.id);
        const nextItems =
          idx >= 0
            ? baseItems.map((x, i) => (i === idx ? { ...x, quantity: x.quantity + 1 } : x))
            : [...baseItems, { listingId: listing.id, quantity: 1 }];
        return { ...prev, storeId: listing.storeId, items: nextItems };
      });
    }

    try {
      const res = await api.addToCart(listing.id, 1, replaceStore);
      setCart(res.cart);
      setAllKnownListings((prev) => ({ ...prev, [listing.id]: listing }));
    } catch (err) {
      setCart(previousCart);
      if (err instanceof ApiError && err.code === 'STORE_CONFLICT') {
        setStoreConflictPrompt({ listing });
        return;
      }
      pushToast({ tone: 'error', title: 'Could not update basket', description: (err as Error).message });
    } finally { cartMutation.current = false; setCartBusy(false); }
  }

  async function handleUpdateCartQty(listingId: string, nextQty: number) {
    if (!user) return;
    const stock = stockByListing[listingId];
    if (nextQty > (cartQtyByListing[listingId] ?? 0) && (!stock || stock.stockStatus === 'OUT_OF_STOCK' || nextQty > stock.availableQty)) {
      pushToast({
        tone: 'warning',
        title: stock ? 'Maximum available quantity reached (' + stock.availableQty + ')' : 'Stock has not been confirmed',
      });
      return;
    }

    if (cartMutation.current) return;
    cartMutation.current = true;
    setCartBusy(true);
    const previousCart = cart;
    // Optimistic quantity adjustment
    setCart((prev) => {
      const items =
        nextQty <= 0
          ? prev.items.filter((i) => i.listingId !== listingId)
          : prev.items.map((i) => (i.listingId === listingId ? { ...i, quantity: nextQty } : i));
      return { ...prev, storeId: items.length === 0 ? null : prev.storeId, items };
    });

    try {
      const res = await api.updateCartQty(listingId, nextQty);
      setCart(res.cart);
    } catch (err) {
      setCart(previousCart);
      pushToast({ tone: 'error', title: 'Basket sync failed', description: (err as Error).message });
    } finally { cartMutation.current = false; setCartBusy(false); }
  }

  async function handleOpenCompare(listing: ListingItem) {
    try {
      const res = await api.getListingDetails(listing.id);
      const ids = [res.listing.id, ...res.alternatives.map((a) => a.id)];
      const avRes = await api.getAvailability(ids).catch(() => ({ items: [] as StockAvailability[] }));
      const availById: Record<string, StockAvailability> = {};
      for (const s of avRes.items) availById[s.listingId] = s;
      setStockByListing((prev) => ({ ...prev, ...availById }));
      setCompareModal({ primary: res.listing, alternatives: res.alternatives, availById });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Unable to load store prices', description: (err as Error).message });
    }
  }

  const compareOptionsSorted = useMemo(() => {
    if (!compareModal) return [];
    const all = [compareModal.primary, ...compareModal.alternatives];
    return all.sort((a, b) => a.pricePaise - b.pricePaise);
  }, [compareModal]);

  const lowestComparePrice = compareOptionsSorted[0]?.pricePaise ?? 0;

  function resetFilters() {
    setSelectedCategorySlug('');
    setSelectedStoreId('');
    setSearchInput('');
    setDebouncedSearch('');
  }

  function goHome() {
    resetFilters();
    setActiveView('shop');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  return (
    <div className="min-h-screen bg-zp-bg text-zp-text">
      <StorefrontHeader
        categories={categories}
        selectedCategory={selectedCategorySlug}
        onCategory={(slug) => { setSelectedCategorySlug(slug); setSearchInput(''); setDebouncedSearch(''); setSelectedStoreId(''); setActiveView('shop'); window.scrollTo({ top: 0, behavior: 'auto' }); }}
        zones={HYDERABAD_ZONES}
        zoneIdx={zoneIdx}
        onZoneChange={(index) => {
          setZoneIdx(index);
          setSelectedStoreId('');
          setCompareModal(null);
          setStoreConflictPrompt(null);
        }}
        user={user}
        streamState={streamState}
        lastSyncedAt={lastSyncedAt}
        unreadCount={unreadNotifications}
        cartCount={totalCartCount}
        cartSubtotalPaise={cartSubtotalPaise}
        search={searchInput}
        searchRef={searchInputRef}
        onSearch={(value) => {
          setSearchInput(value);
          setActiveView('shop');
        }}
        showBack={activeView !== 'shop' || Boolean(selectedCategorySlug || selectedStoreId)}
        onHome={goHome}
        onAccount={() => setMenuOpen(true)}
        onNotifications={() => user ? setActiveView('notifications') : setMenuOpen(true)}
        onOrders={() => setActiveView('orders')}
        onCart={() => setCartOpen(true)}
      />
      <main className="zp-page">
        {errorBanner && <ErrorState message={errorBanner} onRetry={() => { setErrorBanner(null); setRetryVersion((value) => value + 1); }} />}
        {activeView === 'shop' && (
          <Storefront
            area={selectedArea.area}
            categories={categories}
            stores={areaReady ? nearbyStores : []}
            listings={listings}
            stock={stockByListing}
            quantities={cartQtyByListing}
            selectedCategory={selectedCategorySlug}
            selectedStore={selectedStoreId}
            search={debouncedSearch}
            categoriesLoading={loading}
            storesLoading={!areaReady}
            catalogLoading={catalogLoading || catalogResolvedKey !== catalogKey || searchInput.trim() !== debouncedSearch}
            cartBusy={cartBusy}
            onCategory={setSelectedCategorySlug}
            onStore={setSelectedStoreId}
            onReset={resetFilters}
            onAdd={handleAddToCart}
            onQuantity={handleUpdateCartQty}
            onCompare={handleOpenCompare}
          />
        )}

        {activeView === 'orders' && (
          <section aria-label="My Orders" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-xl font-bold text-zp-text">My Orders</h1>
              <Button variant="outline" size="xs" onClick={() => void api.listOrders().then((r) => setOrders(r.orders))}>
                Sync Orders
              </Button>
            </div>
            {orders.length === 0 ? (
              <EmptyState
                icon={<ShoppingBag className="h-5 w-5" />}
                title="No orders placed yet"
                description="Browse nearby Hyderabad stores to place your first hyperlocal order."
                action={<Button size="sm" onClick={() => setActiveView('shop')}>Browse Stores</Button>}
              />
            ) : (
              <div className="space-y-3">
                {orders.map((ord) => (
                  <Card key={ord.id} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-zp-text">
                          #{ord.orderNumber} — {ord.storeName}
                        </p>
                        <p className="text-xs text-zp-text-secondary">
                          {ord.deliveryLabel} ({ord.deliveryArea}) • {formatInr(ord.totalPaise)} • {formatDateTime(ord.createdAt)}
                        </p>
                      </div>
                      <StatusBadge status={ord.status} />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {(ord.status === 'PAYMENT_PENDING' || ord.status === 'PAYMENT_FAILED') && (
                        <Button
                          size="xs"
                          onClick={async () => {
                            const res = await api.payOrder(ord.id, 'UPI_SIM', 'SUCCESS', crypto.randomUUID());
                            setOrders((prev) => prev.map((x) => (x.id === ord.id ? res.order : x)));
                            pushToast({ tone: 'success', title: `Payment succeeded for #${ord.orderNumber}` });
                          }}
                        >
                          Pay {formatInr(ord.totalPaise)} (UPI Sim)
                        </Button>
                      )}
                      {['PARTNER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(ord.status) && (
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={<Navigation className="h-3.5 w-3.5" />}
                          onClick={async () => {
                            try {
                              const tr = await api.getOrderTracking(ord.id);
                              setTrackingModal({ orderNumber: ord.orderNumber, tracking: tr.tracking });
                            } catch (err) {
                              pushToast({ tone: 'warning', title: (err as Error).message });
                            }
                          }}
                        >
                          Live Tracking
                        </Button>
                      )}
                      {['PENDING_STORE_CONFIRMATION', 'PAYMENT_PENDING', 'CONFIRMED'].includes(ord.status) && (
                        <Button variant="danger" size="xs" onClick={() => setCancelTargetOrder(ord)}>
                          Cancel Order
                        </Button>
                      )}
                      {ord.status === 'DELIVERED' && (
                        <Button
                          variant="outline"
                          size="xs"
                          leftIcon={<Star className="h-3.5 w-3.5 text-zp-primary" />}
                          onClick={() => setFeedbackOrder(ord)}
                        >
                          Rate & Feedback
                        </Button>
                      )}
                    </div>

                    {ord.alternativeOptions && ord.alternativeOptions.length > 0 && ord.status === 'CANCELLED' && (
                      <div className="rounded-xl border border-zp-brand-border bg-zp-tint/40 p-3.5 space-y-2">
                        <p className="text-xs font-bold text-zp-primary-deep">
                          Alternative Hyderabad Store Available (Confirm Updated Total)
                        </p>
                        {ord.alternativeOptions.map((alt) => (
                          <div key={alt.storeId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-zp-text">
                              {alt.storeName} — New Total: <strong>{formatInr(alt.totalPaise)}</strong>
                            </span>
                            <Button
                              size="xs"
                              onClick={async () => {
                                const created = await api.confirmAlternative(
                                  ord.id,
                                  alt.storeId,
                                  alt.totalPaise,
                                  crypto.randomUUID(),
                                );
                                setOrders((prev) => [created.order, ...prev]);
                                pushToast({ tone: 'success', title: `Reordered from ${alt.storeName}` });
                              }}
                            >
                              Confirm Store & Place
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            )}
          </section>
        )}

        {activeView === 'notifications' && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h1 className="text-xl font-bold text-zp-text">Notifications</h1>
              <Button
                variant="outline"
                size="xs"
                onClick={async () => {
                  await api.markAllNotificationsRead();
                  const r = await api.getNotifications();
                  setNotifications(r.notifications);
                }}
              >
                Mark all read
              </Button>
            </div>
            {notifications.length === 0 ? (
              <EmptyState icon={<Bell className="h-5 w-5" />} title="No notifications yet" />
            ) : (
              <div className="space-y-2">
                {notifications.map((n) => (
                  <Card key={n.id} padding="sm">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-zp-text">{n.title}</p>
                      <StatusBadge status={n.status === 'READ' ? 'COMPLETED' : 'PENDING'} label={n.status === 'READ' ? 'Read' : 'Unread'} />
                    </div>
                    <p className="mt-1 text-xs text-zp-text-secondary">{n.body}</p>
                  </Card>
                ))}
              </div>
            )}
          </section>
        )}

        {activeView === 'support' && (
          <section className="grid gap-6 lg:grid-cols-2">
            <Card>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await api.createTicket({ category: 'ORDER_SUPPORT', subject: ticketSubject, description: ticketDesc });
                  setTicketSubject('');
                  setTicketDesc('');
                  const res = await api.getTickets();
                  setTickets(res.tickets);
                  pushToast({ tone: 'success', title: 'Support ticket submitted' });
                }}
                className="space-y-3"
              >
                <h1 className="text-lg font-bold text-zp-text">Open Support Ticket</h1>
                <Input label="Subject" value={ticketSubject} onChange={(e) => setTicketSubject(e.target.value)} required />
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zp-text" htmlFor="cust-ticket-desc">Description</label>
                  <textarea
                    id="cust-ticket-desc"
                    value={ticketDesc}
                    onChange={(e) => setTicketDesc(e.target.value)}
                    placeholder="Describe your issue"
                    rows={3}
                    required
                    className="w-full rounded-lg border border-zp-border px-3 py-2 text-sm text-zp-text"
                  />
                </div>
                <Button type="submit">Submit Ticket</Button>
              </form>
            </Card>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-zp-text">Your Tickets</h2>
                <Button variant="outline" size="xs" onClick={async () => setTickets((await api.getTickets()).tickets)}>
                  Refresh
                </Button>
              </div>
              {tickets.length === 0 ? (
                <EmptyState title="No support tickets opened" />
              ) : (
                tickets.map((t) => (
                  <Card key={t.id} padding="sm" className="text-sm space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="font-bold text-zp-text">
                        {t.ticketNumber}: {t.subject}
                      </p>
                      <StatusBadge status={t.status} />
                    </div>
                    {t.resolutionNote && <p className="text-xs text-zp-text-secondary">{t.resolutionNote}</p>}
                  </Card>
                ))
              )}
            </div>
          </section>
        )}

        {activeView === 'about' && (
          <Card className="max-w-3xl space-y-3">
            <h1 className="text-xl font-bold text-zp-text">About ZIPPIT</h1>
            <p className="text-sm text-zp-text-secondary">
              Zippit brings local stores, restaurants and delivery partners together in Ameerpet, SR Nagar and Punjagutta. Partner stores manage their own inventory and confirm availability before fulfillment. This is a demonstration marketplace.
            </p>
          </Card>
        )}

        {activeView === 'terms' && (
          <Card className="max-w-3xl space-y-3">
            <h1 className="text-xl font-bold text-zp-text">Terms, Privacy & Platform Policies</h1>
            <ul className="list-disc pl-5 text-sm text-zp-text-secondary space-y-1.5">
              <li>All monetary payments in this demonstration are simulated with strict integer-paisa server calculation.</li>
              <li>Store partners confirm physical inventory before payment capture; rejected orders release inventory holds immediately.</li>
              <li>Delivery partners see only general neighborhood area until explicitly accepting a delivery offer.</li>
            </ul>
          </Card>
        )}
      </main>

      <ConfirmationDialog
        open={Boolean(storeConflictPrompt)}
        onClose={() => setStoreConflictPrompt(null)}
        title="Replace Current Basket?"
        description={
          storeConflictPrompt
            ? `Your basket currently holds items from another partner store. Replace it with items from ${storeConflictPrompt.listing.storeName}?`
            : ''
        }
        confirmLabel="Replace Basket"
        onConfirm={async () => {
          if (!storeConflictPrompt) return;
          const target = storeConflictPrompt.listing;
          setStoreConflictPrompt(null);
          await handleAddToCart(target, true);
        }}
      />

      <ConfirmationDialog
        open={Boolean(cancelTargetOrder)}
        onClose={() => setCancelTargetOrder(null)}
        title="Cancel Order?"
        variant="danger"
        confirmLabel="Confirm Cancellation"
        description={
          cancelTargetOrder
            ? `Are you sure you want to cancel order #${cancelTargetOrder.orderNumber}? Reserved stock will be released immediately.`
            : ''
        }
        onConfirm={async () => {
          if (!cancelTargetOrder) return;
          const res = await api.cancelOrder(cancelTargetOrder.id, 'Customer requested cancellation');
          setOrders((prev) => prev.map((x) => (x.id === res.order.id ? res.order : x)));
          setCancelTargetOrder(null);
          pushToast({ tone: 'info', title: `Order #${res.order.orderNumber} cancelled` });
        }}
      />

      {/* Accessible Focus-Trapped Store Price Comparison Modal */}
      <Modal
        open={Boolean(compareModal)}
        onClose={() => setCompareModal(null)}
        title={compareModal?.primary.product.name ?? 'Compare Stores'}
        subtitle={
          compareModal ? `${compareModal.primary.product.brand} • ${compareModal.primary.product.unitLabel}` : undefined
        }
      >
        {compareModal && (
          <div className="space-y-4">
            <p className="text-xs text-zp-text-secondary">{compareModal.primary.product.description}</p>
            <div className="space-y-2.5">
              {compareOptionsSorted.map((opt) => {
                const st = storeById[opt.storeId];
                const av = compareModal.availById[opt.id];
                const isClosed = st?.isOpen !== true;
                const isOos = !av || av.stockStatus === 'OUT_OF_STOCK' || av.availableQty <= 0;
                const isCheapest = opt.pricePaise === lowestComparePrice;
                const highest = Math.max(...compareOptionsSorted.map((o) => o.pricePaise));
                const savingsPaise = highest - opt.pricePaise;

                return (
                  <div
                    key={opt.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
                      isCheapest ? 'border-zp-primary bg-zp-tint/20' : 'border-zp-border bg-white'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-zp-text">{opt.storeName}</span>
                        {isCheapest && <StatusBadge status="APPROVED" label="Best Price" showIcon={false} tone="approved" />}
                        {av && <StatusBadge status={av.stockStatus} />}
                        {isClosed && <StatusBadge status="CLOSED" />}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zp-text-secondary">
                        <span className="font-bold text-zp-text">{formatInr(opt.pricePaise)}</span>
                        {savingsPaise > 0 && (
                          <span className="font-semibold text-zp-success-text">Save {formatInr(savingsPaise)}</span>
                        )}
                        {st && <span>• {st.straightLineDistanceKm.toFixed(1)} km</span>}
                      </div>
                    </div>
                    <Button
                      size="xs"
                      disabled={isClosed || isOos}
                      onClick={async () => {
                        await handleAddToCart(opt);
                        setCompareModal(null);
                      }}
                    >
                      {isClosed ? 'Closed' : isOos ? 'Out of Stock' : 'Add'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(trackingModal)}
        onClose={() => setTrackingModal(null)}
        title={trackingModal ? `Live Tracking • #${trackingModal.orderNumber}` : 'Live Tracking'}
      >
        {trackingModal && (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zp-text-secondary">Current Status</span>
              <StatusBadge status={trackingModal.tracking.status} />
            </div>
            {trackingModal.tracking.partner && (
              <div className="rounded-xl border border-zp-border bg-zp-bg p-3 text-xs space-y-1">
                <p className="font-bold text-zp-text">{trackingModal.tracking.partner.fullName}</p>
                <p className="text-zp-text-secondary">
                  {trackingModal.tracking.partner.vehicleType} • Rating {trackingModal.tracking.partner.ratingAvg.toFixed(1)}
                </p>
              </div>
            )}
            {trackingModal.tracking.liveLocation && (
              <p className="text-xs text-zp-text-secondary">
                Last GPS Ping: {trackingModal.tracking.liveLocation.lat.toFixed(4)},{' '}
                {trackingModal.tracking.liveLocation.lng.toFixed(4)}
              </p>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(feedbackOrder)}
        onClose={() => setFeedbackOrder(null)}
        title={feedbackOrder ? `Rate Order #${feedbackOrder.orderNumber}` : 'Order Feedback'}
        size="sm"
      >
        {feedbackOrder && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.submitFeedback({
                orderId: feedbackOrder.id,
                storeId: feedbackOrder.storeId,
                storeRating,
                deliveryRating,
                comment: feedbackComment || undefined,
              });
              setFeedbackOrder(null);
              setFeedbackComment('');
              pushToast({ tone: 'success', title: 'Thank you for your feedback' });
            }}
            className="space-y-3"
          >
            <Input
              label="Store Quality (1-5)"
              type="number"
              min={1}
              max={5}
              value={storeRating}
              onChange={(e) => setStoreRating(Number(e.target.value))}
            />
            <Input
              label="Delivery Experience (1-5)"
              type="number"
              min={1}
              max={5}
              value={deliveryRating}
              onChange={(e) => setDeliveryRating(Number(e.target.value))}
            />
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zp-text" htmlFor="fb-comment">Comments (optional)</label>
              <textarea
                id="fb-comment"
                value={feedbackComment}
                onChange={(e) => setFeedbackComment(e.target.value)}
                placeholder="Share what went well..."
                rows={2}
                className="w-full rounded-lg border border-zp-border px-3 py-2 text-sm text-zp-text"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setFeedbackOrder(null)}>Cancel</Button>
              <Button type="submit" size="sm">Submit Feedback</Button>
            </div>
          </form>
        )}
      </Modal>

      <CartAndCheckoutDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        user={user}
        cart={cart}
        listingsById={allKnownListings}
        stockByListing={stockByListing}
        addresses={addresses}
        selectedArea={selectedArea}
        feePolicy={feePolicy}
        onUpdateQty={handleUpdateCartQty}
        onClearCart={async () => {
          await api.clearCart();
          setCart({ storeId: null, items: [] });
        }}
        onOrderPlaced={(ord) => {
          setOrders((prev) => [ord, ...prev.filter((x) => x.id !== ord.id)]);
          setCart({ storeId: null, items: [] });
        }}
        onRequireAuth={() => {
          setCartOpen(false);
          setMenuOpen(true);
        }}
      />

      <AccountMenuDrawer
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        user={user}
        onAuthenticated={async (logged) => {
          setUser(logged);
          setMenuOpen(false);
          await refreshUserData(logged);
        }}
        onLogout={async () => {
          await api.logout();
          setUser(null);
          await refreshUserData(null);
          setMenuOpen(false);
        }}
        addresses={addresses}
        onAddressesUpdated={async () => {
          const r = await api.getAddresses();
          setAddresses(r.addresses);
        }}
        onSelectSection={async (sec) => {
          setActiveView(sec);
          if (sec === 'support' && user) {
            const res = await api.getTickets();
            setTickets(res.tickets);
          }
        }}
      />

      <footer className="zp-footer">
        <div className="zp-footer-inner">
          <span><strong>Zippit</strong> · Everything at your doorstep.</span>
          <span>Hyderabad marketplace · Demo payments only</span>
        </div>
      </footer>
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <CustomerMarketplace />
    </ToastProvider>
  );
}

export default App;
