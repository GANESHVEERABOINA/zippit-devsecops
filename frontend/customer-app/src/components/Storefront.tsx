import { useRef, type RefObject } from 'react';
import { Apple, Milk, ShoppingBasket, CookingPot, CakeSlice, CupSoda, Fish, Baby, Flower2, Sandwich, ArrowLeft, ArrowRight, Bell, ChevronDown, ChevronLeft, ChevronRight, MapPin, Minus, Package, Plus, Search, ShoppingBag, Store, User, Zap } from 'lucide-react';
import type { AuthUser, Category, ListingItem, NearbyStore, StockAvailability } from '../lib/api';
import { formatInr, getInitials, safeText } from '../lib/format';
import type { StreamConnectionState } from '../lib/sse';
import { ConnectionIndicator, EmptyState, SearchInput, Skeleton } from './ui';

const CATEGORY_IMAGES: Record<string, string> = {
  'home-grocery': '/assets/categories/home-grocery.png',
  vegetables: '/assets/categories/vegetables.png',
  'fresh-fruits': '/assets/categories/fresh-fruits.svg',
  'dairy-products': '/assets/categories/dairy-products.png',
  'pooja-items': '/assets/categories/pooja-items.png',
  biryani: '/assets/categories/biryani.png',
  'snacks-and-fast-food': '/assets/categories/snacks-fast-food.png',
  'soft-drinks': '/assets/categories/soft-drinks.png',
  tiffins: '/assets/categories/tiffins.png',
  'fish-and-meat': '/assets/categories/fish-and-meat.png',
  'women-and-baby-care': '/assets/categories/women-baby-care.png',
  'cakes-and-sweets': '/assets/categories/cakes-sweets.png',
};
const DEPARTMENT_ICONS: Record<string, typeof ShoppingBasket> = {
  'home-grocery': ShoppingBasket, vegetables: Apple, 'fresh-fruits': Apple, 'dairy-products': Milk,
  'pooja-items': Flower2, biryani: CookingPot, 'snacks-and-fast-food': Sandwich,
  'soft-drinks': CupSoda, tiffins: CookingPot, 'fish-and-meat': Fish,
  'women-and-baby-care': Baby, 'cakes-and-sweets': CakeSlice,
};
const DEFAULT_IMAGE = '/assets/categories/home-grocery.png';

const CAMPAIGNS = [
  { slug: 'vegetables', title: 'Fresh from the market', description: 'Colourful vegetables for everyday cooking.', tone: 'fresh', image: '/assets/categories/vegetables.png', action: 'Shop vegetables' },
  { slug: 'home-grocery', title: 'Stock up your kitchen', description: 'Pantry favourites and daily essentials.', tone: 'pantry', image: '/assets/categories/home-grocery.png', action: 'Shop groceries' },
  { slug: 'dairy-products', title: 'Start fresh every day', description: 'Milk and dairy for your daily routine.', tone: 'dairy', image: '/assets/categories/dairy-products.png', action: 'Shop dairy' },
] as const;

function CampaignRail({ categories, onCategory }: { categories: Category[]; onCategory: (slug: string) => void }) {
  const rail = useRef<HTMLDivElement>(null);
  // Marketing cards are editorial content, not a second catalog or invented stock.
  function scroll(direction: number) {
    const first = rail.current?.firstElementChild;
    if (first instanceof HTMLElement) rail.current?.scrollBy?.({ left: direction * (first.offsetWidth + 14), behavior: 'auto' });
  }
  return (
    <section className="zp-campaign-section" aria-label="Discover everyday essentials">
      <div className="zp-campaign-rail" ref={rail}>
        {CAMPAIGNS.map(campaign => {
          const category = categories.find(item => item.slug === campaign.slug);
          return (
            <article className={'zp-campaign zp-campaign-' + campaign.tone} key={campaign.slug}>
              <div className="zp-campaign-copy">
                <h2>{campaign.title}</h2>
                <p>{campaign.description}</p>
                <button type="button" disabled={!category} onClick={() => category && onCategory(category.slug)}>{campaign.action}<ArrowRight size={15} aria-hidden="true" /></button>
              </div>
              <div className="zp-campaign-image"><ProductImage src={campaign.image} fallback={DEFAULT_IMAGE} name="" /></div>
            </article>
          );
        })}
      </div>
      <div className="zp-campaign-controls">
        <button className="zp-icon-btn" type="button" aria-label="Previous promotion" onClick={() => scroll(-1)}><ChevronLeft size={18} /></button>
        <button className="zp-icon-btn" type="button" aria-label="Next promotion" onClick={() => scroll(1)}><ChevronRight size={18} /></button>
      </div>
    </section>
  );
}

function ProductImage({ src, fallback, name }: { src: string; fallback: string; name: string }) {
  return (
    <img
      key={src || fallback}
      src={src || fallback}
      alt={name}
      loading="lazy"
      decoding="async"
      onLoad={(event) => { event.currentTarget.style.visibility = ''; }}
      onError={(event) => {
        const image = event.currentTarget;
        if (image.getAttribute('src') !== fallback) image.src = fallback;
        else image.style.visibility = 'hidden';
      }}
    />
  );
}

interface HeaderProps {
  categories: Category[];
  selectedCategory: string;
  onCategory: (slug: string) => void;
  zones: readonly { area: string }[];
  zoneIdx: number;
  onZoneChange: (index: number) => void;
  user: AuthUser | null;
  streamState: StreamConnectionState;
  lastSyncedAt: Date | null;
  unreadCount: number;
  cartCount: number;
  cartSubtotalPaise: number;
  search: string;
  searchRef: RefObject<HTMLInputElement>;
  onSearch: (value: string) => void;
  showBack: boolean;
  onHome: () => void;
  onAccount: () => void;
  onNotifications: () => void;
  onOrders: () => void;
  onCart: () => void;
}

export function StorefrontHeader({
  categories, selectedCategory, onCategory, zones, zoneIdx, onZoneChange, user, streamState, lastSyncedAt, unreadCount,
  cartCount, cartSubtotalPaise, search, searchRef, onSearch, showBack,
  onHome, onAccount, onNotifications, onOrders, onCart,
}: HeaderProps) {
  return (
    <header className="zp-header">
      <div className="zp-header-main">
        <button type="button" className="zp-brand" onClick={onHome} aria-label="Zippit home">
          <span className="zp-brand-mark"><Zap size={23} fill="currentColor" strokeWidth={1.5} aria-hidden="true" /></span>
          <span className="zp-wordmark">ZIPPIT</span>
        </button>
        <div className="zp-location">
          <MapPin size={21} aria-hidden="true" />
          <div className="zp-location-text">
            <label htmlFor="hyderabad-zone">Delivering to</label>
            <div className="zp-location-select">
              <select id="hyderabad-zone" value={zoneIdx} onChange={(event) => onZoneChange(Number(event.target.value))}>
                {zones.map((zone, index) => <option key={zone.area} value={index}>{zone.area}, Hyderabad</option>)}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </div>
          </div>
        </div>
        <div className="zp-search">
          {showBack && <button type="button" className="zp-icon-btn" onClick={onHome} aria-label="Back to shop"><ArrowLeft size={20} /></button>}
          <SearchInput ref={searchRef} aria-label="Search for products" value={search} shortcutHint="/" onClear={() => onSearch('')} onChange={(event) => onSearch(event.target.value)} placeholder="Search for milk, bread, vegetables..." />
        </div>
        <div className="zp-header-actions">
          {user && <button type="button" className="zp-header-action zp-orders-action" onClick={onOrders}><Package size={21} aria-hidden="true" /><span>Orders</span></button>}
          <button type="button" className="zp-header-action" onClick={onAccount} aria-label="Open account menu"><User size={21} aria-hidden="true" /><span>{user ? 'Account' : 'Login'}</span></button>
          <button type="button" className="zp-header-action zp-notification-action" onClick={onNotifications} aria-label={'Notifications' + (unreadCount ? ' (' + unreadCount + ' unread)' : '')}>
            <span className="zp-notification-icon"><Bell size={21} aria-hidden="true" />{unreadCount > 0 && <span className="zp-notification-dot" />}</span><span>Alerts</span>
          </button>
          <button type="button" className="zp-cart-button" onClick={onCart} aria-label="Open Cart">
            <ShoppingBag size={21} aria-hidden="true" />
            <span className="zp-cart-label"><strong>My cart</strong><small>{cartCount ? cartCount + (cartCount === 1 ? ' item' : ' items') : 'Empty'}</small></span>
            {cartCount > 0 && cartSubtotalPaise > 0 && <span className="zp-cart-price">{formatInr(cartSubtotalPaise)}</span>}
          </button>
        </div>
      </div>
      <nav className="zp-departments" aria-label="Shop departments">
        <button type="button" aria-pressed={!selectedCategory} onClick={() => onCategory('')}><ShoppingBag size={19} aria-hidden="true" /> All</button>
        {categories.map(category => { const Icon = DEPARTMENT_ICONS[category.slug] ?? ShoppingBasket; return <button key={category.id} type="button" aria-pressed={selectedCategory === category.slug} onClick={() => onCategory(category.slug)}><Icon size={19} aria-hidden="true" />{category.name}</button>; })}
      </nav>
      {user && <div className="zp-sync"><ConnectionIndicator state={streamState} lastSyncedAt={lastSyncedAt} /></div>}
    </header>
  );
}

interface ShopProps {
  area: string;
  categories: Category[];
  stores: NearbyStore[];
  listings: ListingItem[];
  stock: Record<string, StockAvailability>;
  quantities: Record<string, number>;
  selectedCategory: string;
  selectedStore: string;
  search: string;
  categoriesLoading: boolean;
  storesLoading: boolean;
  catalogLoading: boolean;
  cartBusy: boolean;
  onCategory: (slug: string) => void;
  onStore: (id: string) => void;
  onReset: () => void;
  onAdd: (item: ListingItem) => Promise<void>;
  onQuantity: (id: string, quantity: number) => Promise<void>;
  onCompare: (item: ListingItem) => Promise<void>;
}

function ProductCard({
  item, stock, quantity, storeOpen, busy, onAdd, onQuantity, onCompare,
}: {
  item: ListingItem;
  stock?: StockAvailability;
  quantity: number;
  storeOpen: boolean;
  busy: boolean;
  onAdd: ShopProps['onAdd'];
  onQuantity: ShopProps['onQuantity'];
  onCompare: ShopProps['onCompare'];
}) {
  const hasStock = Boolean(stock && stock.stockStatus !== 'OUT_OF_STOCK' && stock.availableQty > 0);
  const canAdd = item.isListed && storeOpen && hasStock && !busy;
  const discount = item.mrpPaise > item.pricePaise ? Math.round((item.mrpPaise - item.pricePaise) / item.mrpPaise * 100) : 0;
  const status = !storeOpen ? 'Store closed' : !item.isListed || (stock && !hasStock) ? 'Unavailable' : !stock ? 'Stock not confirmed' : stock.stockStatus === 'LOW_STOCK' ? 'Only ' + stock.availableQty + ' left' : '';
  return (
    <article className="zp-product">
      <div className="zp-product-photo">
        <ProductImage src={item.product.imageUrl} fallback={CATEGORY_IMAGES[item.product.category.slug] || DEFAULT_IMAGE} name={item.product.name} />
        {discount > 0 && <span className="zp-discount">{discount}% OFF</span>}
      </div>
      <div className="zp-product-details">
        <span className="zp-product-store" title={item.storeName}>{item.storeName}</span>
        <h3>{item.product.name}</h3>
        <span className="zp-product-unit">{item.product.unitLabel}</span>
        <div className="zp-stock-line">{status && <span className={hasStock && storeOpen ? 'zp-stock-low' : 'zp-stock-muted'}>{status}</span>}</div>
        <div className="zp-product-buy">
          <div className="zp-price"><strong>{formatInr(item.pricePaise)}</strong>{item.mrpPaise > item.pricePaise && <del>{formatInr(item.mrpPaise)}</del>}</div>
          {quantity > 0 ? (
            <div className="zp-stepper">
              <button type="button" aria-label={'Decrease quantity of ' + item.product.name} disabled={busy} onClick={() => void onQuantity(item.id, quantity - 1)}><Minus size={15} /></button>
              <span aria-live="polite">{quantity}</span>
              <button type="button" aria-label={'Increase quantity of ' + item.product.name} disabled={!canAdd || quantity >= (stock?.availableQty ?? 0)} onClick={() => void onQuantity(item.id, quantity + 1)}><Plus size={15} /></button>
            </div>
          ) : <button type="button" className="zp-add" disabled={!canAdd} onClick={() => void onAdd(item)} aria-label={'Add ' + item.product.name + ' to basket'}>ADD <Plus size={14} /></button>}
        </div>
        <button type="button" className="zp-compare" onClick={() => void onCompare(item)}>Compare <ArrowRight size={12} aria-hidden="true" /></button>
      </div>
    </article>
  );
}

export function Storefront({
  area, categories, stores, listings, stock, quantities, selectedCategory, selectedStore, search,
  categoriesLoading, storesLoading, catalogLoading, cartBusy, onCategory, onStore, onReset,
  onAdd, onQuantity, onCompare,
}: ShopProps) {
  const catalogRef = useRef<HTMLElement>(null);
  const storeRail = useRef<HTMLDivElement>(null);
  const isHome = !selectedCategory && !search && !selectedStore;
  const activeCategory = categories.find((category) => category.slug === selectedCategory);
  const activeStore = stores.find((store) => store.id === selectedStore);
  const storesById = new Map(stores.map((store) => [store.id, store]));
  const title = search ? 'Results for “' + search + '”' : activeCategory?.name ?? activeStore?.name ?? 'Shop nearby products';
  const groupedListings = new Map<string, { name: string; items: ListingItem[] }>();
  for (const item of listings) {
    const category = item.product.category;
    const group = groupedListings.get(category.slug);
    if (group) group.items.push(item);
    else groupedListings.set(category.slug, { name: category.name, items: [item] });
  }
  const shelves = [...groupedListings.entries()].sort(([left], [right]) =>
    (categories.find(c => c.slug === left)?.sortOrder ?? 999) - (categories.find(c => c.slug === right)?.sortOrder ?? 999));
  function jumpToCatalog() { catalogRef.current?.scrollIntoView?.({ block: 'start', behavior: 'auto' }); }
  function renderProduct(item: ListingItem) {
    return <ProductCard key={item.id} item={item} stock={stock[item.id]} quantity={quantities[item.id] ?? 0} storeOpen={storesById.get(item.storeId)?.isOpen === true} busy={cartBusy} onAdd={onAdd} onQuantity={onQuantity} onCompare={onCompare} />;
  }
  const nearbySection = (
    <section aria-label="Nearby partner stores" className="zp-section">
        <div className="zp-section-heading">
          <div><h2>Stores near {area}</h2><p>Shop from local Zippit partners.</p></div>
          <div className="zp-rail-controls">
            {selectedStore && <button type="button" className="zp-text-button" onClick={() => onStore('')}>All stores</button>}
            {stores.length > 1 && <><button type="button" className="zp-icon-btn" aria-label="Scroll stores left" onClick={() => storeRail.current?.scrollBy?.({ left: -280, behavior: 'auto' })}><ChevronLeft size={20} /></button><button type="button" className="zp-icon-btn" aria-label="Scroll stores right" onClick={() => storeRail.current?.scrollBy?.({ left: 280, behavior: 'auto' })}><ChevronRight size={20} /></button></>}
          </div>
        </div>
        {storesLoading ? <div className="zp-store-rail">{Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-24 w-64 shrink-0" />)}</div> : stores.length ? (
          <div className="zp-store-rail" ref={storeRail}>
            {stores.map((store) => (
              <button type="button" className="zp-store-card" key={store.id} aria-pressed={selectedStore === store.id} onClick={() => onStore(selectedStore === store.id ? '' : store.id)}>
                <span className="zp-store-avatar">{getInitials(store.name)}</span>
                <span className="zp-store-info">
                  <strong>{store.name}</strong>
                  <span>{safeText(store.area)} · {store.straightLineDistanceKm.toFixed(1)} km away</span>
                  <span className={store.isOpen ? 'zp-store-open' : 'zp-store-closed'}>{store.isOpen ? 'Open' : 'Closed · opens ' + safeText(store.openingTime)}</span>
                </span>
              </button>
            ))}
          </div>
        ) : <EmptyState icon={<Store size={22} />} title="No partner stores in this area" description="Choose another delivery area to browse available stores." />}
      </section>
  );
  return (
    <div className="zp-storefront">
      {isHome && <CampaignRail categories={categories} onCategory={onCategory} />}
      {isHome && (
        <section aria-label="Product categories" className="zp-section">
          <div className="zp-section-heading"><div><h2>Shop by Category</h2></div><button className="zp-text-button" type="button" onClick={jumpToCatalog}>Browse products <span aria-hidden="true">›</span></button></div>
          {categoriesLoading && categories.length === 0 ? (
            <div className="zp-category-grid">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-28" />)}</div>
          ) : categories.length ? (
            <div className="zp-category-grid">
              {[...categories].sort((left, right) => left.sortOrder - right.sortOrder).map((category) => (
                <button type="button" className="zp-category" key={category.id} onClick={() => onCategory(category.slug)}>
                  <span className="zp-category-photo"><ProductImage src={CATEGORY_IMAGES[category.slug] || category.imageUrl} fallback={CATEGORY_IMAGES[category.slug] || DEFAULT_IMAGE} name="" /></span>
                  <span>{category.name}</span>
                </button>
              ))}
            </div>
          ) : <EmptyState title="Categories are unavailable" description="Please try again when the catalog is available." />}
        </section>
      )}
      {!isHome && nearbySection}
      <section ref={catalogRef} aria-label="Products catalog" className="zp-section zp-catalog">
        <div className="zp-section-heading">
          <div><h2>{title}</h2><p>{catalogLoading || storesLoading ? 'Finding nearby products…' : listings.length + (listings.length === 1 ? ' listing' : ' listings') + (activeCategory && activeStore ? ' · ' + activeStore.name : '')}</p></div>
          {!isHome && <button type="button" className="zp-text-button" onClick={onReset}>Clear filters</button>}
        </div>
        {!isHome && <div className="zp-filter-rail" aria-label="Filter by category">
          <button type="button" aria-pressed={!selectedCategory} onClick={() => onCategory('')}>All categories</button>
          {categories.map((category) => <button type="button" key={category.id} aria-pressed={selectedCategory === category.slug} onClick={() => onCategory(selectedCategory === category.slug ? '' : category.slug)}>{category.name}</button>)}
        </div>}
        {catalogLoading || storesLoading ? <div className="zp-product-grid">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-64" />)}</div> : listings.length ? (
          isHome ? (
            <div className="zp-shelves">
              {shelves.map(([slug, group]) => (
                <section key={slug} className="zp-shelf" aria-label={group.name + ' products'}>
                  <div className="zp-section-heading">
                    <h3>{group.name}</h3>
                    <button type="button" className="zp-text-button" onClick={() => onCategory(slug)}>See all <span aria-hidden="true">›</span></button>
                  </div>
                  <div className="zp-product-rail" tabIndex={0} aria-label={'Browse ' + group.name}>
                    {group.items.map(renderProduct)}
                  </div>
                </section>
              ))}
            </div>
          ) : <div className="zp-product-grid">{listings.map(renderProduct)}</div>
        ) : <EmptyState icon={<Search size={22} />} title="No matching items found" description="Try a different category, store or search term." action={<button type="button" className="zp-text-button" onClick={onReset}>Reset filters</button>} />}
      </section>
      {isHome && nearbySection}
    </div>
  );
}
