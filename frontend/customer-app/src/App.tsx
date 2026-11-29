import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Minus,
  Navigation,
  Plus,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  User,
} from 'lucide-react';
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
import { formatDateTime, formatInr, getInitials, safeText } from './lib/format';
import { startAuthenticatedSse, type StreamConnectionState } from './lib/sse';
import { CartAndCheckoutDrawer } from './components/CartAndCheckoutDrawer';
import { AccountMenuDrawer } from './components/AccountMenuDrawer';
import {
  Button,
  Card,
  ConfirmationDialog,
  ConnectionIndicator,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  Modal,
  SearchInput,
  Skeleton,
  StatusBadge,
  ToastProvider,
  useToast,
} from './components/ui';

const HYDERABAD_ZONES = [
  { label: 'Home', area: 'Ameerpet', addressLine: 'Maitrivanam Main Road, Ameerpet, Hyderabad', lat: 17.4375, lng: 78.4483 },
  { label: 'Work', area: 'SR Nagar', addressLine: 'Community Hall Lane, SR Nagar, Hyderabad', lat: 17.4446, lng: 78.4455 },
  { label: 'Central', area: 'Punjagutta', addressLine: 'Somajiguda Circle, Punjagutta, Hyderabad', lat: 17.4256, lng: 78.4512 },
];

const CATEGORY_ASSET_MAP: Record<string, string> = {
  'home-grocery': '/assets/categories/home-grocery.png',
  vegetables: '/assets/categories/vegetables.png',
  'fresh-fruits': '/assets/categories/fresh-fruits.svg',
  'dairy-products': '/assets/categories/dairy-products.png',
  'pooja-items': '/assets/categories/pooja-items.png',
  biryani: '/assets/categories/biryani.png',
  'snacks-and-fast-food': '/assets/categories/snacks-fastfood.png',
  'soft-drinks': '/assets/categories/soft-drinks.png',
  tiffins: '/assets/categories/tiffins.png',
  'fish-and-meat': '/assets/categories/fish-meat.png',
  'women-and-baby-care': '/assets/categories/women-baby-care.png',
  'cakes-and-sweets': '/assets/categories/cakes-sweets.png',
};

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
  const storeCarouselRef = useRef<HTMLDivElement | null>(null);

  const selectedArea = HYDERABAD_ZONES[zoneIdx] ?? HYDERABAD_ZONES[0]!;

  // Global "/" search shortcut (when focus is outside inputs/textareas)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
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
  }, [refreshUserData]);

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
        setSelectedStoreId((prev) => (prev && !res.stores.some((s) => s.id === prev) ? '' : prev));
      } catch (err) {
        if (active) setErrorBanner((err as Error).message);
      }
    }
    void loadAreaStores();
    return () => {
      active = false;
    };
  }, [selectedArea.lat, selectedArea.lng]);

  useEffect(() => {
    let active = true;
    async function loadCatalog() {
      setCatalogLoading(true);
      try {
        const storeIds = nearbyStores.filter((s) => !selectedStoreId || s.id === selectedStoreId).map((s) => s.id);
        const res = await api.getListings({
          category: selectedCategorySlug || undefined,
          storeId: selectedStoreId || undefined,
          storeIds: !selectedStoreId && storeIds.length > 0 ? storeIds : undefined,
          q: debouncedSearch || undefined,
          limit: 60,
        });
        if (!active) return;
        setListings(res.items);
        setAllKnownListings((prev) => {
          const next = { ...prev };
          for (const item of res.items) next[item.id] = item;
          return next;
        });
        const av = await api.getAvailability(res.items.map((i) => i.id));
        if (!active) return;
        const map: Record<string, StockAvailability> = {};
        for (const s of av.items) map[s.listingId] = s;
        setStockByListing((prev) => ({ ...prev, ...map }));
      } catch (err) {
        if (active) setErrorBanner((err as Error).message);
      } finally {
        if (active) setCatalogLoading(false);
      }
    }
    void loadCatalog();
    return () => {
      active = false;
    };
  }, [nearbyStores, selectedStoreId, selectedCategorySlug, debouncedSearch]);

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
    const storeClosed = storeById[listing.storeId]?.isOpen === false;
    if (storeClosed) {
      pushToast({ tone: 'warning', title: `${listing.storeName} is currently closed` });
      return;
    }
    const stock = stockByListing[listing.id];
    if (stock && (stock.stockStatus === 'OUT_OF_STOCK' || stock.availableQty <= 0)) {
      pushToast({ tone: 'warning', title: `${listing.product.name} is out of stock` });
      return;
    }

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
    }
  }

  async function handleUpdateCartQty(listingId: string, nextQty: number) {
    if (!user) return;
    const stock = stockByListing[listingId];
    if (nextQty > (cartQtyByListing[listingId] ?? 0) && stock && nextQty > stock.availableQty) {
      pushToast({
        tone: 'warning',
        title: `Maximum available quantity reached (${stock.availableQty})`,
      });
      return;
    }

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
    }
  }

  async function handleOpenCompare(listing: ListingItem) {
    try {
      const res = await api.getListingDetails(listing.id);
      const ids = [res.listing.id, ...res.alternatives.map((a) => a.id)];
      const avRes = await api.getAvailability(ids).catch(() => ({ items: [] as StockAvailability[] }));
      const availById: Record<string, StockAvailability> = {};
      for (const s of avRes.items) availById[s.listingId] = s;
      setCompareModal({ primary: res.listing, alternatives: res.alternatives, availById });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Unable to load store prices', description: (err as Error).message });
    }
  }

  function scrollStores(direction: 'left' | 'right') {
    const el = storeCarouselRef.current;
    if (!el) return;
    el.scrollBy({ left: direction === 'left' ? -300 : 300, behavior: 'smooth' });
  }

  const compareOptionsSorted = useMemo(() => {
    if (!compareModal) return [];
    const all = [compareModal.primary, ...compareModal.alternatives];
    return all.sort((a, b) => a.pricePaise - b.pricePaise);
  }, [compareModal]);

  const lowestComparePrice = compareOptionsSorted[0]?.pricePaise ?? 0;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Sticky backdrop-blur SaaS Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <IconButton
                label="Open account menu"
                variant="default"
                size="md"
                onClick={() => setMenuOpen(true)}
              >
                <User className="h-4 w-4 text-[#0F172A]" />
              </IconButton>

              <button
                type="button"
                onClick={() => {
                  setSelectedCategorySlug('');
                  setSelectedStoreId('');
                  setActiveView('shop');
                }}
                className="flex items-center gap-2.5 text-left"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#5B5BD6] font-extrabold text-white shadow-xs">
                  Z
                </span>
                <span>
                  <span className="block text-base font-extrabold tracking-tight leading-none text-[#0F172A]">ZIPPIT</span>
                  <span className="block text-[11px] font-medium text-[#475569]">Everything at your doorstep</span>
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {user && <ConnectionIndicator state={streamState} lastSyncedAt={lastSyncedAt} />}

              <div className="flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs">
                <MapPin className="h-3.5 w-3.5 text-[#5B5BD6]" aria-hidden="true" />
                <label htmlFor="hyderabad-zone" className="sr-only">Delivery Area</label>
                <select
                  id="hyderabad-zone"
                  value={zoneIdx}
                  onChange={(e) => setZoneIdx(Number(e.target.value))}
                  className="bg-transparent font-semibold text-[#0F172A] focus:outline-none"
                >
                  {HYDERABAD_ZONES.map((z, idx) => (
                    <option key={z.area} value={idx}>
                      {z.area}, Hyderabad
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                aria-label={`Notifications${unreadNotifications > 0 ? ` (${unreadNotifications} unread)` : ''}`}
                onClick={() => {
                  if (!user) setMenuOpen(true);
                  else setActiveView('notifications');
                }}
                className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              >
                <Bell className="h-4 w-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#5B5BD6] px-1 text-[10px] font-bold text-white">
                    {unreadNotifications}
                  </span>
                )}
              </button>

              <button
                type="button"
                aria-label="Open Cart"
                onClick={() => setCartOpen(true)}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#5B5BD6] px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#4F46C5]"
              >
                <ShoppingBag className="h-4 w-4 shrink-0" />
                <span>Basket</span>
                <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {totalCartCount}
                </span>
                {cartSubtotalPaise > 0 && (
                  <span className="hidden border-l border-white/25 pl-2 font-bold sm:inline">
                    {formatInr(cartSubtotalPaise)}
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            {(activeView !== 'shop' || selectedCategorySlug) && (
              <Button
                variant="outline"
                size="sm"
                leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
                onClick={() => {
                  setActiveView('shop');
                  setSelectedCategorySlug('');
                }}
              >
                Back
              </Button>
            )}
            <SearchInput
              ref={searchInputRef}
              aria-label="Search for products"
              value={searchInput}
              shortcutHint="/"
              onClear={() => setSearchInput('')}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (activeView !== 'shop') setActiveView('shop');
              }}
              placeholder="Search products, brands, categories, or Hyderabad partner stores..."
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-7">
        {errorBanner && <ErrorState message={errorBanner} onRetry={() => setErrorBanner(null)} />}

        {activeView === 'shop' && (
          <>
            {/* Horizontal Partner Store Carousel with edge fade + chevrons */}
            <section aria-label="Nearby partner stores" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-sm font-bold uppercase tracking-wider text-[#475569]">
                    Partner Stores Near {selectedArea.area} ({nearbyStores.length})
                  </h1>
                  <p className="text-xs text-[#475569]">
                    Real-time shelf inventory • Free delivery over {formatInr(feePolicy.freeDeliveryThresholdPaise)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {selectedStoreId && (
                    <Button variant="ghost" size="xs" onClick={() => setSelectedStoreId('')}>
                      Show all stores
                    </Button>
                  )}
                  <div className="hidden sm:flex items-center gap-1">
                    <IconButton label="Scroll stores left" size="sm" onClick={() => scrollStores('left')}>
                      <ChevronLeft className="h-4 w-4" />
                    </IconButton>
                    <IconButton label="Scroll stores right" size="sm" onClick={() => scrollStores('right')}>
                      <ChevronRight className="h-4 w-4" />
                    </IconButton>
                  </div>
                </div>
              </div>

              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-4 bg-gradient-to-r from-[#F8FAFC] to-transparent" />
                <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-4 bg-gradient-to-l from-[#F8FAFC] to-transparent" />
                <div
                  ref={storeCarouselRef}
                  className="flex gap-3 overflow-x-auto scroll-smooth no-scrollbar pb-1 px-0.5"
                >
                  {nearbyStores.map((st) => {
                    const selected = selectedStoreId === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setSelectedStoreId(selected ? '' : st.id)}
                        className={`min-w-64 shrink-0 rounded-xl border p-3.5 text-left transition-all ${
                          selected
                            ? 'border-[#5B5BD6] bg-[#E0E7FF]/30 ring-2 ring-[#5B5BD6]'
                            : st.isOpen
                              ? 'border-[#E2E8F0] bg-white hover:border-[#5B5BD6]/60'
                              : 'border-[#E2E8F0] bg-[#F1F5F9]/75 opacity-80 hover:opacity-100'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E0E7FF] text-xs font-bold text-[#3730A3]">
                              {getInitials(st.name)}
                            </span>
                            <span className="truncate text-sm font-bold text-[#0F172A]">{st.name}</span>
                          </div>
                          <StatusBadge status={st.isOpen ? 'OPEN' : 'CLOSED'} />
                        </div>
                        <p className="mt-2 text-xs text-[#475569]">
                          {safeText(st.area)} • {st.straightLineDistanceKm.toFixed(1)} km • ~{st.avgPrepMinutes} min prep
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#475569]">
                          {st.isOpen
                            ? `Hours: ${safeText(st.openingTime)}–${safeText(st.closingTime)}`
                            : `Closed now • Opens ${safeText(st.openingTime)}`}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Categories Grid + Storefront Hero Callout */}
            {!selectedCategorySlug && !debouncedSearch && (
              <section aria-label="Product categories" className="space-y-4">
                <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">Browse Categories</h2>
                {loading && categories.length === 0 ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <Skeleton key={i} className="h-36" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                    {categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategorySlug(cat.slug)}
                        className="group relative h-36 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-[#5B5BD6]"
                      >
                        <img
                          src={cat.imageUrl || CATEGORY_ASSET_MAP[cat.slug] || '/assets/categories/home-grocery.png'}
                          alt={cat.name}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <div className="absolute inset-x-2 bottom-2 rounded-lg bg-[#0F172A]/85 px-2.5 py-1.5 text-center backdrop-blur-xs">
                          <span className="text-xs font-bold text-white">{cat.name}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <Card className="flex flex-col items-center justify-between gap-4 sm:flex-row">
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E0E7FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#3730A3]">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      Local Hyderabad Partners
                    </span>
                    <h3 className="text-base font-bold text-[#0F172A]">
                      Real physical stock from Ameerpet, SR Nagar & Punjagutta stores
                    </h3>
                    <p className="text-xs text-[#475569]">
                      Delivery fee {formatInr(feePolicy.deliveryChargePaise)} • Free delivery above{' '}
                      {formatInr(feePolicy.freeDeliveryThresholdPaise)}
                    </p>
                  </div>
                  <img
                    src="/assets/promo-banner.png"
                    alt="Zippit partner stores delivery banner"
                    className="h-24 w-48 shrink-0 rounded-lg border border-[#E2E8F0] object-cover"
                  />
                </Card>
              </section>
            )}

            {/* Catalog Product Grid */}
            <section aria-label="Products catalog" className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-lg font-bold text-[#0F172A]">
                  {selectedCategorySlug
                    ? categories.find((c) => c.slug === selectedCategorySlug)?.name ?? 'Category Items'
                    : debouncedSearch
                      ? `Search Results for "${debouncedSearch}"`
                      : 'Fresh Picks Near You'}
                </h2>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {categories.map((cat) => {
                    const active = selectedCategorySlug === cat.slug;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategorySlug(active ? '' : cat.slug)}
                        className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                          active
                            ? 'border-[#5B5BD6] bg-[#5B5BD6] text-white'
                            : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                        }`}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {catalogLoading && listings.length === 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <Skeleton key={i} className="h-64" />
                  ))}
                </div>
              ) : listings.length === 0 ? (
                <EmptyState
                  icon={<Store className="h-5 w-5" />}
                  title="No matching items found"
                  description="Try clearing your search or switching stores to explore other nearby listings."
                  action={
                    (selectedCategorySlug || selectedStoreId || searchInput) ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSelectedCategorySlug('');
                          setSelectedStoreId('');
                          setSearchInput('');
                        }}
                      >
                        Reset filters
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {listings.map((item) => {
                    const qtyInCart = cartQtyByListing[item.id] ?? 0;
                    const stock = stockByListing[item.id];
                    const stockStatus = stock?.stockStatus ?? 'IN_STOCK';
                    const outOfStock = stockStatus === 'OUT_OF_STOCK' || (stock && stock.availableQty <= 0);
                    const storeClosed = storeById[item.storeId]?.isOpen === false;
                    const discountPct =
                      item.mrpPaise > item.pricePaise
                        ? Math.round(((item.mrpPaise - item.pricePaise) / item.mrpPaise) * 100)
                        : 0;
                    const atStockCap = typeof stock?.availableQty === 'number' && qtyInCart >= stock.availableQty;
                    const fallbackImg = CATEGORY_ASSET_MAP[item.product.category.slug] || '/assets/categories/home-grocery.png';

                    return (
                      <article
                        key={item.id}
                        className={`flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-3 transition-shadow hover:shadow-sm ${
                          outOfStock || storeClosed ? 'opacity-80' : ''
                        }`}
                      >
                        <div>
                          <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-[#F8FAFC]">
                            <img
                              src={item.product.imageUrl || fallbackImg}
                              alt={item.product.name}
                              onError={(e) => {
                                e.currentTarget.src = fallbackImg;
                              }}
                              className="h-full w-full object-contain p-1.5"
                            />
                            {discountPct > 0 && (
                              <span className="absolute right-1.5 top-1.5 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-bold text-[#166534]">
                                {discountPct}% OFF
                              </span>
                            )}
                            {stockStatus === 'LOW_STOCK' && !outOfStock && (
                              <StatusBadge
                                status="LOW_STOCK"
                                label={`Low (${stock?.availableQty ?? 0})`}
                                className="absolute left-1.5 top-1.5"
                              />
                            )}
                            {outOfStock && (
                              <StatusBadge status="OUT_OF_STOCK" className="absolute left-1.5 top-1.5" />
                            )}
                          </div>

                          <p className="mt-2 truncate text-[11px] font-semibold text-[#5B5BD6]">{item.storeName}</p>
                          <h3 className="mt-0.5 line-clamp-2 min-h-[2.25rem] text-sm font-bold text-[#0F172A]">
                            {item.product.name}
                          </h3>
                          <p className="text-xs text-[#475569]">{item.product.unitLabel}</p>
                        </div>

                        <div className="mt-3 space-y-2.5">
                          <div className="flex items-baseline justify-between gap-1">
                            <div>
                              <span className="text-sm font-extrabold text-[#0F172A]">{formatInr(item.pricePaise)}</span>
                              {item.mrpPaise > item.pricePaise && (
                                <span className="ml-1.5 text-xs text-[#475569] line-through">
                                  {formatInr(item.mrpPaise)}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleOpenCompare(item)}
                              className="text-[11px] font-semibold text-[#5B5BD6] hover:text-[#4F46C5] hover:underline"
                            >
                              Compare
                            </button>
                          </div>

                          {qtyInCart > 0 ? (
                            <div className="flex h-8 items-center justify-between rounded-lg bg-[#5B5BD6] px-1.5 text-white">
                              <button
                                type="button"
                                aria-label={`Decrease quantity of ${item.product.name}`}
                                onClick={() => void handleUpdateCartQty(item.id, qtyInCart - 1)}
                                className="rounded p-1 hover:bg-white/15"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="text-xs font-bold">{qtyInCart}</span>
                              <button
                                type="button"
                                disabled={atStockCap || Boolean(storeClosed)}
                                aria-label={`Increase quantity of ${item.product.name}`}
                                onClick={() => void handleUpdateCartQty(item.id, qtyInCart + 1)}
                                className="rounded p-1 hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={Boolean(outOfStock || storeClosed)}
                              onClick={() => void handleAddToCart(item)}
                              className="w-full border-[#5B5BD6] text-[#5B5BD6] hover:bg-[#5B5BD6] hover:text-white disabled:border-[#E2E8F0] disabled:text-[#475569] disabled:hover:bg-white"
                            >
                              {storeClosed ? 'Store Closed' : outOfStock ? 'Unavailable' : 'Add to Basket'}
                            </Button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {activeView === 'orders' && (
          <section aria-label="My Orders" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-xl font-bold text-[#0F172A]">My Orders</h1>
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
                        <p className="text-sm font-bold text-[#0F172A]">
                          #{ord.orderNumber} — {ord.storeName}
                        </p>
                        <p className="text-xs text-[#475569]">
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
                          leftIcon={<Star className="h-3.5 w-3.5 text-[#5B5BD6]" />}
                          onClick={() => setFeedbackOrder(ord)}
                        >
                          Rate & Feedback
                        </Button>
                      )}
                    </div>

                    {ord.alternativeOptions && ord.alternativeOptions.length > 0 && ord.status === 'CANCELLED' && (
                      <div className="rounded-xl border border-[#C7D2FE] bg-[#E0E7FF]/40 p-3.5 space-y-2">
                        <p className="text-xs font-bold text-[#3730A3]">
                          Alternative Hyderabad Store Available (Confirm Updated Total)
                        </p>
                        {ord.alternativeOptions.map((alt) => (
                          <div key={alt.storeId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-[#0F172A]">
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
              <h1 className="text-xl font-bold text-[#0F172A]">Notifications</h1>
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
                      <p className="text-sm font-bold text-[#0F172A]">{n.title}</p>
                      <StatusBadge status={n.status === 'READ' ? 'COMPLETED' : 'PENDING'} label={n.status === 'READ' ? 'Read' : 'Unread'} />
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">{n.body}</p>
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
                <h1 className="text-lg font-bold text-[#0F172A]">Open Support Ticket</h1>
                <Input label="Subject" value={ticketSubject} onChange={(e) => setTicketSubject(e.target.value)} required />
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#0F172A]" htmlFor="cust-ticket-desc">Description</label>
                  <textarea
                    id="cust-ticket-desc"
                    value={ticketDesc}
                    onChange={(e) => setTicketDesc(e.target.value)}
                    placeholder="Describe your issue"
                    rows={3}
                    required
                    className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm text-[#0F172A]"
                  />
                </div>
                <Button type="submit">Submit Ticket</Button>
              </form>
            </Card>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-[#0F172A]">Your Tickets</h2>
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
                      <p className="font-bold text-[#0F172A]">
                        {t.ticketNumber}: {t.subject}
                      </p>
                      <StatusBadge status={t.status} />
                    </div>
                    {t.resolutionNote && <p className="text-xs text-[#475569]">{t.resolutionNote}</p>}
                  </Card>
                ))
              )}
            </div>
          </section>
        )}

        {activeView === 'about' && (
          <Card className="max-w-3xl space-y-3">
            <h1 className="text-xl font-bold text-[#0F172A]">About ZIPPIT</h1>
            <p className="text-sm text-[#475569]">
              ZIPPIT is a security-first hyperlocal multi-vendor delivery marketplace connecting Hyderabad residents in Ameerpet, SR Nagar, and Punjagutta directly with approved local stores, restaurants, and verified delivery partners. Zippit never operates phantom warehouses; every listing reflects partner-store physical stock.
            </p>
          </Card>
        )}

        {activeView === 'terms' && (
          <Card className="max-w-3xl space-y-3">
            <h1 className="text-xl font-bold text-[#0F172A]">Terms, Privacy & Platform Policies</h1>
            <ul className="list-disc pl-5 text-sm text-[#475569] space-y-1.5">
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
            <p className="text-xs text-[#475569]">{compareModal.primary.product.description}</p>
            <div className="space-y-2.5">
              {compareOptionsSorted.map((opt) => {
                const st = storeById[opt.storeId];
                const av = compareModal.availById[opt.id];
                const isClosed = st?.isOpen === false;
                const isOos = av ? av.stockStatus === 'OUT_OF_STOCK' || av.availableQty <= 0 : false;
                const isCheapest = opt.pricePaise === lowestComparePrice;
                const highest = Math.max(...compareOptionsSorted.map((o) => o.pricePaise));
                const savingsPaise = highest - opt.pricePaise;

                return (
                  <div
                    key={opt.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
                      isCheapest ? 'border-[#5B5BD6] bg-[#E0E7FF]/20' : 'border-[#E2E8F0] bg-white'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#0F172A]">{opt.storeName}</span>
                        {isCheapest && <StatusBadge status="APPROVED" label="Best Price" showIcon={false} tone="approved" />}
                        {av && <StatusBadge status={av.stockStatus} />}
                        {isClosed && <StatusBadge status="CLOSED" />}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                        <span className="font-bold text-[#0F172A]">{formatInr(opt.pricePaise)}</span>
                        {savingsPaise > 0 && (
                          <span className="font-semibold text-[#166534]">Save {formatInr(savingsPaise)}</span>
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
              <span className="text-xs font-semibold text-[#475569]">Current Status</span>
              <StatusBadge status={trackingModal.tracking.status} />
            </div>
            {trackingModal.tracking.partner && (
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1">
                <p className="font-bold text-[#0F172A]">{trackingModal.tracking.partner.fullName}</p>
                <p className="text-[#475569]">
                  {trackingModal.tracking.partner.vehicleType} • Rating {trackingModal.tracking.partner.ratingAvg.toFixed(1)}
                </p>
              </div>
            )}
            {trackingModal.tracking.liveLocation && (
              <p className="text-xs text-[#475569]">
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
              <label className="block text-xs font-semibold text-[#0F172A]" htmlFor="fb-comment">Comments (optional)</label>
              <textarea
                id="fb-comment"
                value={feedbackComment}
                onChange={(e) => setFeedbackComment(e.target.value)}
                placeholder="Share what went well..."
                rows={2}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm text-[#0F172A]"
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

      <footer className="mt-12 border-t border-[#E2E8F0] bg-white py-5">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 text-xs text-[#475569] sm:px-6 lg:px-8">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[#5B5BD6]" aria-hidden="true" />
            ZIPPIT Hyperlocal Marketplace • Hyderabad, India
          </span>
          <span>All prices displayed in INR (₹)</span>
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
