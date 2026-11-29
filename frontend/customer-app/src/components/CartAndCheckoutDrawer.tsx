import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  api,
  type AuthUser,
  type CartState,
  type CustomerAddress,
  type FeePolicy,
  type ListingItem,
  type OrderRecord,
  type StockAvailability,
} from '../lib/api';
import { formatInr } from '../lib/format';
import { Button, Drawer, EmptyState, Select, StatusBadge } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  cart: CartState;
  listingsById: Record<string, ListingItem>;
  stockByListing: Record<string, StockAvailability>;
  addresses: CustomerAddress[];
  selectedArea: { label: string; area: string; addressLine: string; lat: number; lng: number };
  feePolicy: FeePolicy;
  onUpdateQty: (listingId: string, quantity: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onOrderPlaced: (order: OrderRecord) => void;
  onRequireAuth: () => void;
}

export function CartAndCheckoutDrawer({
  open,
  onClose,
  user,
  cart,
  listingsById,
  stockByListing,
  addresses,
  selectedArea,
  feePolicy,
  onUpdateQty,
  onClearCart,
  onOrderPlaced,
  onRequireAuth,
}: Props) {
  const [step, setStep] = useState<'cart' | 'checkout' | 'placed'>('cart');
  const [selectedAddrId, setSelectedAddrId] = useState<string>(addresses[0]?.id ?? '');
  const [paymentMethod, setPaymentMethod] = useState<'UPI_SIM' | 'CARD_SIM' | 'COD_SIM'>('UPI_SIM');
  const [simulateOutcome, setSimulateOutcome] = useState<'SUCCESS' | 'FAIL'>('SUCCESS');
  const [placedOrder, setPlacedOrder] = useState<OrderRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedAddrId && addresses[0]?.id) {
      setSelectedAddrId(addresses[0].id);
    }
  }, [addresses, selectedAddrId]);

  const subtotalPaise = cart.items.reduce((sum, item) => {
    const listing = listingsById[item.listingId];
    return sum + (listing ? listing.pricePaise * item.quantity : 0);
  }, 0);

  const threshold = feePolicy.freeDeliveryThresholdPaise ?? 0;
  const freeDeliveryUnlocked = threshold > 0 && subtotalPaise >= threshold;
  const remainingForFreePaise = threshold > 0 ? Math.max(0, threshold - subtotalPaise) : 0;
  const thresholdProgressPct = threshold > 0 ? Math.min(100, Math.round((subtotalPaise / threshold) * 100)) : 0;

  const deliveryFee = cart.items.length > 0 ? (freeDeliveryUnlocked ? 0 : feePolicy.deliveryChargePaise) : 0;
  const platformFee = cart.items.length > 0 ? feePolicy.platformFeePaise : 0;
  const grandTotal = subtotalPaise + deliveryFee + platformFee;
  const storeName = cart.items.length > 0 ? listingsById[cart.items[0]!.listingId]?.storeName ?? 'Partner Store' : '';
  const activeAddress = addresses.find((a) => a.id === selectedAddrId) ?? addresses[0];

  function handleClose() {
    setStep('cart');
    setErrorMsg(null);
    onClose();
  }

  async function handlePlaceOrder() {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!cart.storeId || cart.items.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const addrPayload = activeAddress
        ? {
            deliveryAddressId: activeAddress.id,
            deliveryLabel: activeAddress.label,
            deliveryArea: activeAddress.areaName,
            deliveryAddressLine: activeAddress.addressLine1,
            deliveryLat: activeAddress.latitude,
            deliveryLng: activeAddress.longitude,
          }
        : {
            deliveryLabel: selectedArea.label,
            deliveryArea: selectedArea.area,
            deliveryAddressLine: selectedArea.addressLine,
            deliveryLat: selectedArea.lat,
            deliveryLng: selectedArea.lng,
          };

      const res = await api.createOrder(
        {
          storeId: cart.storeId,
          ...addrPayload,
          items: cart.items,
        },
        crypto.randomUUID(),
      );
      setPlacedOrder(res.order);
      onOrderPlaced(res.order);
      setStep('placed');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulatePay() {
    if (!placedOrder) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.payOrder(placedOrder.id, paymentMethod, simulateOutcome, crypto.randomUUID());
      setPlacedOrder(res.order);
      onOrderPlaced(res.order);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const drawerFooter =
    step !== 'placed' && cart.items.length > 0 ? (
      <div className="space-y-3">
        <div className="flex items-center justify-between text-sm font-bold text-zp-text">
          <span>Estimated Total</span>
          <span>{formatInr(grandTotal)}</span>
        </div>
        {step === 'cart' ? (
          <Button
            className="w-full"
            size="lg"
            onClick={() => (user ? setStep('checkout') : onRequireAuth())}
          >
            {user ? 'Proceed to Checkout' : 'Sign In to Checkout'}
          </Button>
        ) : (
          <div className="flex gap-2">
            <Button variant="outline" size="lg" onClick={() => setStep('cart')}>
              Back
            </Button>
            <Button
              className="flex-1"
              size="lg"
              loading={busy}
              leftIcon={<ShieldCheck className="h-4 w-4" />}
              onClick={() => void handlePlaceOrder()}
            >
              {busy ? 'Reserving Store Stock...' : 'Place Order'}
            </Button>
          </div>
        )}
      </div>
    ) : null;

  return (
    <Drawer
      open={open}
      onClose={handleClose}
      title={step === 'cart' ? 'Your Basket' : step === 'checkout' ? 'Checkout' : 'Order Summary'}
      subtitle={storeName && step !== 'placed' ? `Fulfilled by ${storeName}` : undefined}
      footer={drawerFooter}
    >
      <div className="space-y-4">
        {errorMsg && (
          <div role="alert" className="rounded-xl border border-zp-error-border bg-zp-error-bg px-3.5 py-2.5 text-xs font-medium text-zp-error-text">
            {errorMsg}
          </div>
        )}

        {step === 'cart' && (
          <>
            {cart.items.length === 0 ? (
              <EmptyState
                icon={<ShoppingBag className="h-5 w-5" />}
                title="Your basket is empty"
                description="Select fresh products from an open Hyderabad partner store to begin."
              />
            ) : (
              <div className="space-y-3">
                {/* Store-grouped header & Free-delivery progress bar from backend policy */}
                <div className="rounded-xl border border-zp-border bg-white p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-zp-text">
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-zp-primary" aria-hidden="true" />
                      {threshold > 0
                        ? freeDeliveryUnlocked
                          ? 'Free delivery unlocked for this order'
                          : `Add ${formatInr(remainingForFreePaise)} more for FREE delivery`
                        : `Standard Hyderabad delivery fee: ${formatInr(feePolicy.deliveryChargePaise)}`}
                    </span>
                    {threshold > 0 && (
                      <span className="text-[11px] font-bold text-zp-primary">{thresholdProgressPct}%</span>
                    )}
                  </div>
                  {threshold > 0 && (
                    <div
                      role="progressbar"
                      aria-valuenow={thresholdProgressPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Free delivery threshold progress"
                      className="h-2 w-full overflow-hidden rounded-full bg-zp-neutral"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          freeDeliveryUnlocked ? 'bg-zp-success-text' : 'bg-zp-primary'
                        }`}
                        style={{ width: `${thresholdProgressPct}%` }}
                      />
                    </div>
                  )}
                </div>

                {/* Store Group Card */}
                <div className="rounded-xl border border-zp-border bg-white divide-y divide-zp-border">
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-xs font-bold text-zp-text">{storeName}</span>
                    <StatusBadge status="ACTIVE" label={`${cart.items.reduce((s, i) => s + i.quantity, 0)} items`} showIcon={false} tone="in_progress" />
                  </div>
                  {cart.items.map((item) => {
                    const listing = listingsById[item.listingId];
                    if (!listing) return null;
                    const maxAvail = stockByListing[item.listingId]?.availableQty;
                    const atLimit = typeof maxAvail === 'number' && item.quantity >= maxAvail;
                    return (
                      <div key={item.listingId} className="flex items-center gap-3 p-3.5">
                        <img
                          src={listing.product.imageUrl || '/assets/categories/home-grocery.png'}
                          alt={listing.product.name}
                          onError={(e) => {
                            e.currentTarget.src = '/assets/categories/home-grocery.png';
                          }}
                          className="h-14 w-14 shrink-0 rounded-lg border border-zp-border bg-zp-bg object-contain p-1"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-zp-text">{listing.product.name}</p>
                          <p className="text-xs text-zp-text-secondary">{listing.product.unitLabel}</p>
                          <p className="mt-0.5 text-sm font-bold text-zp-text">
                            {formatInr(listing.pricePaise * item.quantity)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 rounded-lg border border-zp-border bg-zp-bg px-1 py-0.5">
                          <button
                            type="button"
                            aria-label={item.quantity <= 1 ? `Remove ${listing.product.name}` : `Decrease ${listing.product.name}`}
                            onClick={() => void onUpdateQty(item.listingId, item.quantity - 1)}
                            className="rounded p-1.5 text-zp-text hover:bg-white"
                          >
                            {item.quantity <= 1 ? (
                              <Trash2 className="h-3.5 w-3.5 text-zp-error-text" />
                            ) : (
                              <Minus className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <span className="min-w-5 text-center text-xs font-bold text-zp-text">{item.quantity}</span>
                          <button
                            type="button"
                            disabled={atLimit}
                            aria-label={`Increase ${listing.product.name}`}
                            onClick={() => void onUpdateQty(item.listingId, item.quantity + 1)}
                            className="rounded p-1.5 text-zp-primary hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void onClearCart()}
                    className="text-xs font-semibold text-zp-error-text hover:underline"
                  >
                    Clear basket
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {step === 'checkout' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-zp-border bg-white p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zp-text-secondary">
                <MapPin className="h-4 w-4 text-zp-primary" aria-hidden="true" />
                <span>Deliver To</span>
              </div>
              {addresses.length > 0 ? (
                <Select
                  aria-label="Delivery address"
                  value={activeAddress?.id ?? ''}
                  onChange={(e) => setSelectedAddrId(e.target.value)}
                >
                  {addresses.map((addr) => (
                    <option key={addr.id} value={addr.id}>
                      {addr.label} — {addr.areaName} ({addr.addressLine1})
                    </option>
                  ))}
                </Select>
              ) : (
                <p className="text-sm text-zp-text">
                  <strong className="font-semibold">{selectedArea.area}:</strong> {selectedArea.addressLine}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-zp-border bg-white p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zp-text-secondary">
                <Wallet className="h-4 w-4 text-zp-primary" aria-hidden="true" />
                <span>Payment Method (Simulated)</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'UPI_SIM' as const, label: 'UPI' },
                  { id: 'CARD_SIM' as const, label: 'Card' },
                  { id: 'COD_SIM' as const, label: 'Cash (COD)' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      paymentMethod === m.id
                        ? 'border-zp-primary bg-zp-tint text-zp-primary-deep'
                        : 'border-zp-border bg-white text-zp-text hover:bg-zp-bg'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="rounded-lg border border-zp-border bg-zp-bg p-3 text-xs text-zp-text-secondary">
                <p className="font-semibold text-zp-text">Two-Stage Store Confirmation</p>
                <p className="mt-0.5">
                  The store verifies physical shelf stock first (120s confirmation SLA). Payment only proceeds once confirmed.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-zp-border bg-white p-4 space-y-2 text-sm">
              <div className="flex justify-between text-zp-text-secondary">
                <span>Item Subtotal</span>
                <span className="font-medium text-zp-text">{formatInr(subtotalPaise)}</span>
              </div>
              <div className="flex justify-between text-zp-text-secondary">
                <span>Delivery Fee</span>
                {freeDeliveryUnlocked && feePolicy.deliveryChargePaise > 0 ? (
                  <span className="flex items-center gap-1.5">
                    <span className="text-xs line-through">{formatInr(feePolicy.deliveryChargePaise)}</span>
                    <span className="font-semibold text-zp-success-text">FREE</span>
                  </span>
                ) : (
                  <span className="font-medium text-zp-text">{formatInr(deliveryFee)}</span>
                )}
              </div>
              <div className="flex justify-between text-zp-text-secondary">
                <span>Platform Fee</span>
                <span className="font-medium text-zp-text">{formatInr(platformFee)}</span>
              </div>
              <div className="flex justify-between border-t border-zp-border pt-2.5 text-base font-bold text-zp-text">
                <span>Total Payable</span>
                <span>{formatInr(grandTotal)}</span>
              </div>
            </div>
          </div>
        )}

        {step === 'placed' && placedOrder && (
          <div className="rounded-xl border border-zp-border bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-7 w-7 shrink-0 text-zp-success-text" aria-hidden="true" />
                <div>
                  <h3 className="text-base font-bold text-zp-text">Order #{placedOrder.orderNumber}</h3>
                  <p className="text-xs text-zp-text-secondary">{placedOrder.storeName}</p>
                </div>
              </div>
              <StatusBadge status={placedOrder.status} />
            </div>

            <div className="space-y-1.5 border-t border-zp-border pt-3 text-xs text-zp-text-secondary">
              <p>Deliver to: <span className="font-semibold text-zp-text">{placedOrder.deliveryArea}</span></p>
              <p>Total: <span className="font-bold text-zp-text">{formatInr(placedOrder.totalPaise)}</span></p>
            </div>

            {(placedOrder.status === 'PAYMENT_PENDING' || placedOrder.status === 'PAYMENT_FAILED') && (
              <div className="space-y-3 border-t border-zp-border pt-3">
                <Select
                  label="Simulated Payment Outcome"
                  value={simulateOutcome}
                  onChange={(e) => setSimulateOutcome(e.target.value as 'SUCCESS' | 'FAIL')}
                >
                  <option value="SUCCESS">Simulate Payment Success</option>
                  <option value="FAIL">Simulate Declined / Failed Payment</option>
                </Select>
                <Button
                  className="w-full"
                  loading={busy}
                  leftIcon={<CreditCard className="h-4 w-4" />}
                  onClick={() => void handleSimulatePay()}
                >
                  {busy ? 'Processing Payment...' : `Pay ${formatInr(placedOrder.totalPaise)}`}
                </Button>
              </div>
            )}

            {placedOrder.status === 'PENDING_STORE_CONFIRMATION' && (
              <p className="rounded-lg bg-zp-warning-bg px-3 py-2 text-xs text-zp-warning-text">
                Awaiting physical shelf confirmation from {placedOrder.storeName}. Track real-time progress under My Orders.
              </p>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
