import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  IndianRupee,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Power,
  ShieldAlert,
  Star,
  Truck,
  Wallet,
  Wrench,
} from 'lucide-react';
import {
  deliveryApi,
  getPartnerApiBase,
  getPartnerToken,
  refreshPartnerSession,
  type PartnerAssignment,
  type PartnerEarningRow,
  type PartnerProfile,
  type PartnerUser,
} from './lib/api';
import { formatDateTime, formatInr, getStatusMeta, safeText } from './lib/format';
import { startAuthenticatedSse, type StreamConnectionState } from './lib/sse';
import {
  Button,
  Card,
  ConfirmationDialog,
  ConnectionIndicator,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  StatusBadge,
  Tabs,
  ToastProvider,
  useToast,
} from './components/ui';

const HYD_SPOTS = [
  { area: 'Ameerpet', lat: 17.4371, lng: 78.4481 },
  { area: 'SR Nagar', lat: 17.4442, lng: 78.4451 },
  { area: 'Punjagutta', lat: 17.4261, lng: 78.4519 },
];

const ACTIVE_STATES = new Set<PartnerAssignment['status']>(['OFFERED', 'ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY']);
const ACTIVE_REVEALED_PII_STATES = new Set<PartnerAssignment['status']>(['ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY']);

function FleetDriverPortal() {
  const { pushToast } = useToast();
  const [user, setUser] = useState<PartnerUser | null>(null);
  const [profile, setProfile] = useState<PartnerProfile | null>(null);
  const [assignments, setAssignments] = useState<PartnerAssignment[]>([]);
  const [earnings, setEarnings] = useState<PartnerEarningRow[]>([]);
  const [totalEarnedPaise, setTotalEarnedPaise] = useState(0);
  const [tickets, setTickets] = useState<Array<{ id: string; ticketNumber: string; subject: string; status: string }>>([]);
  const [tab, setTab] = useState<'tasks' | 'earnings' | 'support'>('tasks');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);

  const [phoneInput, setPhoneInput] = useState('+919849001100');
  const [plateInput, setPlateInput] = useState('TS09EF0001');
  const [ticketSub, setTicketSub] = useState('');
  const [ticketBody, setTicketBody] = useState('');

  // Stream & GPS tracking state
  const [streamState, setStreamState] = useState<StreamConnectionState>('connecting');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [declineTarget, setDeclineTarget] = useState<PartnerAssignment | null>(null);
  const [devDrawerOpen, setDevDrawerOpen] = useState(false);
  const lastPingAtRef = useRef<number>(0);

  const refreshAll = useCallback(async () => {
    setError(null);
    try {
      const me = await deliveryApi.getProfile();
      setProfile(me.partner);
      setNeedsOnboarding(false);
      const [aRes, eRes, tRes] = await Promise.all([
        deliveryApi.getAssignments(),
        deliveryApi.getEarnings(),
        deliveryApi.getTickets().catch(() => ({ tickets: [] })),
      ]);
      setAssignments(aRes.assignments);
      setEarnings(eRes.earnings);
      setTotalEarnedPaise(eRes.totalEarnedPaise);
      setTickets(tRes.tickets);
      setLastSyncedAt(new Date());
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.toLowerCase().includes('not found')) {
        setNeedsOnboarding(true);
      } else {
        setError(msg);
      }
    }
  }, []);

  useEffect(() => {
    void refreshPartnerSession().then((s) => {
      if (s?.user) {
        setUser(s.user);
      }
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    void refreshAll();
  }, [user, refreshAll]);

  // Real-time SSE assignment & offer stream
  useEffect(() => {
    if (!user) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    void getPartnerApiBase().then((baseUrl) => {
      if (cancelled) return;
      unsubscribe = startAuthenticatedSse({
        url: `${baseUrl}/delivery/partner/stream`,
        getToken: getPartnerToken,
        onRefreshToken: async () => (await refreshPartnerSession())?.accessToken ?? null,
        onStateChange: (s) => setStreamState(s),
        onEvent: (eventName) => {
          setLastSyncedAt(new Date());
          if (eventName === 'assignment_update') {
            void refreshAll();
          }
        },
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [user, refreshAll]);

  const activeAssignments = useMemo(
    () => assignments.filter((a) => ACTIVE_STATES.has(a.status)),
    [assignments],
  );
  const completedAssignments = useMemo(
    () => assignments.filter((a) => !ACTIVE_STATES.has(a.status)),
    [assignments],
  );
  const activeDeliveryId = useMemo(
    () => activeAssignments.find((a) => ACTIVE_REVEALED_PII_STATES.has(a.status))?.id,
    [activeAssignments],
  );

  // Real browser Geolocation watchPosition when Online & Approved (cleanly unmounted / cleared offline)
  useEffect(() => {
    if (!user || !profile || profile.approvalStatus !== 'APPROVED' || profile.availabilityStatus === 'OFFLINE') {
      setGpsNotice(null);
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsNotice('Browser GPS unavailable on this device.');
      return;
    }
    if (typeof window !== 'undefined' && !window.isSecureContext && window.location.hostname !== 'localhost') {
      setGpsNotice('Live browser GPS requires HTTPS on non-localhost origins.');
      return;
    }

    setGpsNotice(null);
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastPingAtRef.current < 10_000) return;
        lastPingAtRef.current = now;
        setGpsNotice(null);
        void deliveryApi
          .sendHeartbeat(pos.coords.latitude, pos.coords.longitude, activeDeliveryId, 'GPS')
          .then(() => {
            setProfile((prev) =>
              prev ? { ...prev, currentLat: pos.coords.latitude, currentLng: pos.coords.longitude } : prev,
            );
            setLastSyncedAt(new Date());
          })
          .catch(() => {});
      },
      (geoErr) => {
        if (geoErr.code === 1) setGpsNotice('Location permission denied — enable GPS access to stream live route.');
        else if (geoErr.code === 3) setGpsNotice('GPS signal timed out; waiting for next reading.');
        else setGpsNotice('Waiting for reliable GPS fix.');
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [user, profile?.approvalStatus, profile?.availabilityStatus, activeDeliveryId]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAuthBusy(true);
    try {
      const res = await deliveryApi.login(email.trim(), password);
      setUser(res.user);
      setPassword('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  }

  async function toggleAvailability() {
    if (!profile || profile.approvalStatus !== 'APPROVED' || profile.availabilityStatus === 'ON_DELIVERY') return;
    const nextStatus = profile.availabilityStatus === 'OFFLINE' ? 'ONLINE_AVAILABLE' : 'OFFLINE';
    setAvailabilityBusy(true);
    try {
      const res = await deliveryApi.setAvailability(nextStatus);
      setProfile(res.partner);
      pushToast({
        tone: nextStatus === 'ONLINE_AVAILABLE' ? 'success' : 'info',
        title: nextStatus === 'ONLINE_AVAILABLE' ? 'You are Online & ready for offers' : 'You are now Offline',
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Could not update availability', description: (err as Error).message });
    } finally {
      setAvailabilityBusy(false);
    }
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-4">
        <Card className="w-full max-w-sm space-y-5" padding="lg">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#5B5BD6] text-white shadow-xs">
              <Truck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-[#0F172A]">ZIPPIT Delivery Partner</h1>
              <p className="text-xs text-[#475569]">Hyderabad Fleet Operations</p>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-[#FECACA] bg-[#FEE2E2] px-3 py-2 text-xs font-medium text-[#991B1B]">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-3.5">
            <Input
              id="dp-email"
              label="Partner Email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
            />
            <Input
              id="dp-pw"
              label="Password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" loading={authBusy} className="w-full">
              Sign In to Fleet Portal
            </Button>
            {import.meta.env.DEV && (
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => {
                  setEmail('partner01@zippit.local');
                  setPassword('ZippitDemo@2026!');
                }}
              >
                Fill Demo Partner (Dev Only)
              </Button>
            )}
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F1F5F9]/70 flex flex-col items-center">
      {/* Mobile-First Constrained Shell (max-w-[480px]) */}
      <div className="flex min-h-screen w-full max-w-[480px] flex-col bg-[#F8FAFC] shadow-sm border-x border-[#E2E8F0]">
        {/* Header with Real-time ConnectionIndicator (no prominent manual Refresh clutter) */}
        <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 px-4 py-3 backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#5B5BD6] text-white">
                <Truck className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold text-[#0F172A]">ZIPPIT Fleet</p>
                <p className="truncate text-xs text-[#475569]">{profile?.fullName ?? user.fullName}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <ConnectionIndicator state={streamState} lastSyncedAt={lastSyncedAt} />
              <IconButton
                label="Log out"
                variant="danger"
                size="sm"
                onClick={async () => {
                  await deliveryApi.logout();
                  setUser(null);
                }}
              >
                <LogOut className="h-4 w-4" />
              </IconButton>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 space-y-4">
          {error && <ErrorState message={error} onRetry={() => void refreshAll()} />}

          {needsOnboarding && (
            <Card>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await deliveryApi.registerProfile({
                    fullName: user.fullName,
                    phone: phoneInput,
                    vehicleType: 'TWO_WHEELER',
                    vehicleNumber: plateInput,
                    currentArea: 'Ameerpet',
                    currentLat: 17.4371,
                    currentLng: 78.4481,
                  });
                  await refreshAll();
                }}
                className="space-y-3"
              >
                <h2 className="text-base font-bold text-[#0F172A]">Complete Fleet Onboarding</h2>
                <Input label="Phone" value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} required />
                <Input label="Vehicle Registration" value={plateInput} onChange={(e) => setPlateInput(e.target.value)} required />
                <Button type="submit" className="w-full">Submit for Admin Approval</Button>
              </form>
            </Card>
          )}

          {profile && (
            <Card className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <StatusBadge status={profile.approvalStatus} />
                <StatusBadge status={profile.availabilityStatus} />
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div className="rounded-lg bg-[#F8FAFC] p-2.5 border border-[#E2E8F0]">
                  <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-[#475569]">
                    <MapPin className="h-3 w-3 text-[#5B5BD6]" /> Zone
                  </p>
                  <p className="mt-0.5 truncate text-xs font-bold text-[#0F172A]">{safeText(profile.currentArea)}</p>
                </div>
                <div className="rounded-lg bg-[#F8FAFC] p-2.5 border border-[#E2E8F0]">
                  <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-[#475569]">
                    <CheckCircle2 className="h-3 w-3 text-[#166534]" /> Delivered
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-[#0F172A]">{profile.completedDeliveries}</p>
                </div>
                <div className="rounded-lg bg-[#F8FAFC] p-2.5 border border-[#E2E8F0]">
                  <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-[#475569]">
                    <Star className="h-3 w-3 text-[#92400E]" /> Rating
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-[#0F172A]">{profile.ratingAvg.toFixed(1)}</p>
                </div>
              </div>

              {profile.approvalStatus !== 'APPROVED' && (
                <div className="flex items-start gap-2 rounded-xl bg-[#FEF3C7] p-3 text-xs text-[#92400E]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Admin approval is required before toggling online to receive delivery offers.</span>
                </div>
              )}

              {gpsNotice && (
                <p className="rounded-lg bg-[#F1F5F9] px-3 py-2 text-[11px] text-[#475569]">{gpsNotice}</p>
              )}

              {/* Strict Dev-Only Collapsible GPS Simulator Tools */}
              {import.meta.env.DEV && (
                <div className="border-t border-[#E2E8F0] pt-2.5">
                  <button
                    type="button"
                    aria-expanded={devDrawerOpen}
                    onClick={() => setDevDrawerOpen((v) => !v)}
                    className="flex w-full items-center justify-between text-xs font-semibold text-[#475569] hover:text-[#0F172A]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Wrench className="h-3.5 w-3.5 text-[#5B5BD6]" /> Developer Tools (Dev Only)
                    </span>
                    {devDrawerOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </button>
                  {devDrawerOpen && (
                    <div className="mt-2.5 space-y-2 rounded-lg bg-[#F8FAFC] p-2.5 border border-[#E2E8F0]">
                      <p className="text-[11px] text-[#475569]">Simulate GPS heartbeat in Hyderabad:</p>
                      <div className="flex flex-wrap gap-1.5">
                        {HYD_SPOTS.map((sp) => (
                          <Button
                            key={sp.area}
                            variant="outline"
                            size="xs"
                            leftIcon={<Navigation className="h-3 w-3 text-[#5B5BD6]" />}
                            onClick={async () => {
                              try {
                                await deliveryApi.sendHeartbeat(sp.lat, sp.lng, activeDeliveryId, 'SIMULATOR');
                                await refreshAll();
                                pushToast({ tone: 'info', title: `Simulated ping in ${sp.area}` });
                              } catch (err) {
                                pushToast({ tone: 'error', title: (err as Error).message });
                              }
                            }}
                          >
                            {sp.area}
                          </Button>
                        ))}
                        {activeDeliveryId && (() => {
                          const target = activeAssignments.find((a) => a.id === activeDeliveryId);
                          if (!target || target.deliveryLat === null || target.deliveryLng === null) return null;
                          return (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={async () => {
                                const nextLat = profile.currentLat + (target.deliveryLat! - profile.currentLat) * 0.25;
                                const nextLng = profile.currentLng + (target.deliveryLng! - profile.currentLng) * 0.25;
                                await deliveryApi.sendHeartbeat(nextLat, nextLng, target.id, 'SIMULATOR');
                                await refreshAll();
                                pushToast({ tone: 'info', title: 'Simulated +150m toward dropoff' });
                              }}
                            >
                              Move +150m toward dropoff
                            </Button>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Card>
          )}

          <Tabs
            fullWidth
            ariaLabel="Driver workspace tabs"
            value={tab}
            onChange={(t) => setTab(t)}
            items={[
              { id: 'tasks', label: 'Assignments', count: activeAssignments.length },
              { id: 'earnings', label: 'Earnings', count: formatInr(totalEarnedPaise) },
              { id: 'support', label: 'Support', count: tickets.length },
            ]}
          />

          {/* Active Assignments ONLY (Completed/Delivered/Cancelled moved to Earnings & History) */}
          {tab === 'tasks' && (
            <div className="space-y-3">
              {activeAssignments.length === 0 ? (
                <EmptyState
                  icon={<Truck className="h-5 w-5" />}
                  title="No active delivery assignments"
                  description="Stay Online near Ameerpet, SR Nagar, or Punjagutta stores to receive incoming offers."
                />
              ) : (
                activeAssignments.map((a) => {
                  const canSeeAddress = ACTIVE_REVEALED_PII_STATES.has(a.status);
                  return (
                    <Card key={a.id} className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-[#0F172A]">Order #{a.orderNumber}</p>
                          <p className="text-xs text-[#475569]">Pickup: {a.storeName}</p>
                        </div>
                        <StatusBadge status={a.status} />
                      </div>

                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1.5">
                        <p className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                          <MapPin className="h-3.5 w-3.5 text-[#5B5BD6]" />
                          {a.deliveryArea} ({a.deliveryLabel})
                        </p>
                        {canSeeAddress && a.deliveryAddressLine ? (
                          <div className="space-y-1">
                            <p className="text-[#0F172A]">{a.deliveryAddressLine}</p>
                            {a.deliveryLat !== null && a.deliveryLng !== null && (
                              <a
                                href={`https://www.google.com/maps/dir/?api=1&destination=${a.deliveryLat},${a.deliveryLng}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-[#5B5BD6] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" /> Open Route in Maps
                              </a>
                            )}
                          </div>
                        ) : (
                          <p className="flex items-center gap-1 text-[#475569]">
                            <Lock className="h-3 w-3 text-[#92400E]" /> Full address shared upon accepting offer
                          </p>
                        )}
                        <p className="flex items-center gap-1 pt-1 font-bold text-[#166534]">
                          <IndianRupee className="h-3.5 w-3.5" /> Payout: {formatInr(a.compensationPaise)}
                        </p>
                      </div>

                      {a.status === 'OFFERED' && (
                        <div className="flex gap-2">
                          <Button
                            variant="danger"
                            className="flex-1"
                            onClick={() => setDeclineTarget(a)}
                          >
                            Decline
                          </Button>
                          <Button
                            className="flex-1"
                            onClick={async () => {
                              await deliveryApi.acceptOffer(a.id);
                              pushToast({ tone: 'success', title: `Offer accepted: #${a.orderNumber}` });
                              await refreshAll();
                            }}
                          >
                            Accept Offer
                          </Button>
                        </div>
                      )}

                      {a.status === 'ACCEPTED' && (
                        <Button
                          className="w-full"
                          onClick={async () => {
                            await deliveryApi.advanceStatus(a.id, 'PICKED_UP');
                            await refreshAll();
                          }}
                        >
                          Confirm Order Picked Up
                        </Button>
                      )}

                      {a.status === 'PICKED_UP' && (
                        <Button
                          className="w-full"
                          onClick={async () => {
                            await deliveryApi.advanceStatus(a.id, 'OUT_FOR_DELIVERY');
                            await refreshAll();
                          }}
                        >
                          Start Trip (Out for Delivery)
                        </Button>
                      )}

                      {a.status === 'OUT_FOR_DELIVERY' && (
                        <Button
                          variant="success"
                          className="w-full"
                          leftIcon={<CheckCircle2 className="h-4 w-4" />}
                          onClick={async () => {
                            await deliveryApi.advanceStatus(a.id, 'DELIVERED');
                            pushToast({ tone: 'success', title: `Delivered #${a.orderNumber}` });
                            await refreshAll();
                          }}
                        >
                          Complete Delivery
                        </Button>
                      )}
                    </Card>
                  );
                })
              )}
            </div>
          )}

          {/* Earnings & Completed Delivery History */}
          {tab === 'earnings' && (
            <div className="space-y-4">
              <Card className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#475569]">Total Earnings</p>
                  <p className="mt-0.5 text-2xl font-extrabold text-[#166534]">{formatInr(totalEarnedPaise)}</p>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#DCFCE7] text-[#166534]">
                  <Wallet className="h-5 w-5" />
                </span>
              </Card>

              <Card className="space-y-3">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  Delivery History ({completedAssignments.length})
                </h2>
                {completedAssignments.length === 0 ? (
                  <p className="text-xs text-[#475569]">No completed or archived deliveries yet.</p>
                ) : (
                  <div className="divide-y divide-[#E2E8F0]">
                    {completedAssignments.map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                        <div>
                          <p className="font-bold text-[#0F172A]">
                            #{a.orderNumber} • {a.storeName}
                          </p>
                          <p className="text-[#475569]">
                            {a.deliveryArea} • {formatDateTime(a.deliveredAt ?? a.createdAt)} • Customer address archived
                          </p>
                        </div>
                        <div className="text-right space-y-1">
                          <p className="font-bold text-[#166534]">{formatInr(a.compensationPaise)}</p>
                          <StatusBadge status={a.status} showIcon={false} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {earnings.length > 0 && (
                <Card className="space-y-2.5">
                  <h2 className="text-sm font-bold text-[#0F172A]">Payout Ledger</h2>
                  <div className="divide-y divide-[#E2E8F0] text-xs">
                    {earnings.map((e) => (
                      <div key={e.id} className="flex items-center justify-between py-2">
                        <span className="flex items-center gap-1.5 text-[#475569]">
                          <Clock className="h-3.5 w-3.5" /> Order {e.orderId.slice(0, 8).toUpperCase()} •{' '}
                          {formatDateTime(e.earnedAt ?? e.settledAt)}
                        </span>
                        <span className="font-bold text-[#0F172A]">{formatInr(e.compensationPaise)}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          )}

          {tab === 'support' && (
            <div className="space-y-4">
              <Card>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await deliveryApi.createTicket({
                      category: 'PARTNER_DISPATCH',
                      subject: ticketSub,
                      description: ticketBody,
                    });
                    setTicketSub('');
                    setTicketBody('');
                    pushToast({ tone: 'success', title: 'Support request submitted' });
                    await refreshAll();
                  }}
                  className="space-y-3"
                >
                  <h2 className="text-sm font-bold text-[#0F172A]">Fleet Support Request</h2>
                  <Input label="Subject" value={ticketSub} onChange={(e) => setTicketSub(e.target.value)} required />
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[#0F172A]" htmlFor="dp-tkt-desc">Details</label>
                    <textarea
                      id="dp-tkt-desc"
                      value={ticketBody}
                      onChange={(e) => setTicketBody(e.target.value)}
                      placeholder="Describe dispatch or route issue"
                      rows={3}
                      required
                      className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm text-[#0F172A]"
                    />
                  </div>
                  <Button type="submit" className="w-full">Submit Ticket</Button>
                </form>
              </Card>

              {tickets.length > 0 && (
                <Card className="space-y-2">
                  <h3 className="text-xs font-bold text-[#475569] uppercase">Recent Tickets</h3>
                  {tickets.map((t) => (
                    <div key={t.id} className="flex items-center justify-between border-b border-[#E2E8F0] py-2 text-xs last:border-0">
                      <span className="font-semibold text-[#0F172A]">{t.ticketNumber}: {t.subject}</span>
                      <StatusBadge status={t.status} />
                    </div>
                  ))}
                </Card>
              )}
            </div>
          )}
        </main>

        {/* Thumb-Accessible Sticky Bottom Availability Control */}
        {profile && (
          <div className="sticky bottom-0 z-30 border-t border-[#E2E8F0] bg-white/95 p-3.5 backdrop-blur-md">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#0F172A]">
                  {getStatusMeta(profile.availabilityStatus).label}
                </p>
                <p className="truncate text-[11px] text-[#475569]">
                  {profile.availabilityStatus === 'ON_DELIVERY'
                    ? 'Complete active trip before going offline'
                    : profile.approvalStatus !== 'APPROVED'
                      ? 'Pending administrator approval'
                      : profile.availabilityStatus === 'OFFLINE'
                        ? 'Go online to start receiving orders'
                        : 'Live GPS heartbeat active when supported'}
                </p>
              </div>
              <Button
                variant={profile.availabilityStatus === 'OFFLINE' ? 'primary' : 'outline'}
                size="md"
                loading={availabilityBusy}
                disabled={profile.approvalStatus !== 'APPROVED' || profile.availabilityStatus === 'ON_DELIVERY'}
                leftIcon={<Power className="h-4 w-4" />}
                onClick={() => void toggleAvailability()}
              >
                {profile.availabilityStatus === 'OFFLINE' ? 'Go Online' : 'Go Offline'}
              </Button>
            </div>
          </div>
        )}
      </div>

      <ConfirmationDialog
        open={Boolean(declineTarget)}
        onClose={() => setDeclineTarget(null)}
        variant="danger"
        title={declineTarget ? `Decline Order #${declineTarget.orderNumber}?` : 'Decline Offer'}
        description="Declining passes this delivery offer immediately to the next nearest eligible Hyderabad partner."
        confirmLabel="Decline Offer"
        onConfirm={async () => {
          if (!declineTarget) return;
          await deliveryApi.declineOffer(declineTarget.id);
          setDeclineTarget(null);
          pushToast({ tone: 'info', title: 'Offer declined and reassigned' });
          await refreshAll();
        }}
      />
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <FleetDriverPortal />
    </ToastProvider>
  );
}

export default App;
