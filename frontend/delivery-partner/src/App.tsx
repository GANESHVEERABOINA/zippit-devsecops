import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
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
  Zap,
  Package,
  Headphones,
  ArrowRight,
  Store,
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

  const [phoneInput, setPhoneInput] = useState('');
  const [plateInput, setPlateInput] = useState('');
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
  const [busyAssignment, setBusyAssignment] = useState<string | null>(null);
  const assignmentMutation = useRef(false);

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

  async function updateAssignment(id: string, action: () => Promise<unknown>, title: string) {
    if (assignmentMutation.current || profile?.approvalStatus !== 'APPROVED') return;
    assignmentMutation.current = true;
    setBusyAssignment(id);
    try {
      await action();
      pushToast({ tone: 'success', title });
      await refreshAll();
    } catch (err) {
      pushToast({ tone: 'error', title: 'Delivery update failed', description: (err as Error).message });
      await refreshAll();
    } finally {
      assignmentMutation.current = false;
      setBusyAssignment(null);
    }
  }

  if (!user) {
    return (
      <div className="dp-login">
        <section className="dp-login-brand" aria-label="Partner introduction">
          <div className="dp-brand"><span className="dp-logo"><Zap size={24} fill="currentColor" /></span><span className="dp-wordmark">zippit</span><small>Delivery partners</small></div>
          <div className="dp-login-copy">
            <p className="dp-kicker">YOUR DELIVERY WORKSPACE</p>
            <h2>From local stores<br />to doorsteps.</h2>
            <p>Manage delivery requests, track progress and review earnings in one place.</p>
            <div className="dp-login-steps" aria-hidden="true">
              <div><span><Store size={27} /></span><strong>Pick up</strong></div><ArrowRight size={23} />
              <div><span><Package size={27} /></span><strong>Deliver</strong></div><ArrowRight size={23} />
              <div><span><Wallet size={27} /></span><strong>Earn</strong></div>
            </div>
          </div>
          <p className="dp-login-foot">Everything at your doorstep.</p>
        </section>
        <div className="dp-login-panel">
        <Card className="dp-login-card space-y-5" padding="lg">
          <div className="dp-login-title">
            <p className="dp-eyebrow">PARTNER ACCESS</p>
            <h1>ZIPPIT Delivery Partner</h1>
            <p>Sign in with your delivery partner account.</p>
          </div>
          {error && (
            <div role="alert" className="rounded-xl border border-zp-error-border bg-zp-error-bg px-3 py-2 text-xs font-medium text-zp-error-text">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-3.5">
            <Input
              id="dp-email"
              label="Partner Email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
            />
            <Input
              id="dp-pw"
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" size="lg" loading={authBusy} className="w-full">
              Sign In to Fleet Portal
            </Button>
            <p className="dp-login-note">Administrator approval is required to receive offers. All payouts in this demonstration are simulated.</p>
          </form>
        </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="dp-app">
      <header className="dp-header">
        <div className="dp-header-inner">
          <div className="dp-brand"><span className="dp-logo"><Zap size={23} fill="currentColor" /></span><span className="dp-wordmark">zippit</span><small>Delivery partner</small></div>
          <div className="dp-header-user">
            <ConnectionIndicator state={streamState} lastSyncedAt={lastSyncedAt} />
            <div className="dp-user-name"><strong>{profile?.fullName ?? user.fullName}</strong><small>Partner account</small></div>
            <IconButton label="Log out" size="lg" onClick={async () => {
              await deliveryApi.logout();
              setUser(null);
              setProfile(null);
              setAssignments([]);
              setEarnings([]);
              setTickets([]);
              setTotalEarnedPaise(0);
              setNeedsOnboarding(false);
              setError(null);
              setTab('tasks');
            }}><LogOut size={19} /></IconButton>
          </div>
        </div>
      </header>
      <div className="dp-shell">
        <main className="dp-main">
          <div className="dp-welcome"><div><p className="dp-eyebrow">PARTNER WORKSPACE</p><h1>Welcome, {(profile?.fullName ?? user.fullName).split(' ')[0]}</h1><p>Manage your deliveries and availability.</p></div><span className="dp-demo">Demo marketplace</span></div>
          {error && <ErrorState message={error} onRetry={() => void refreshAll()} />}
          <div className="dp-workspace">
          <aside className="dp-sidebar" aria-label="Partner overview">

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
                <h2 className="text-base font-bold text-zp-text">Complete Fleet Onboarding</h2>
                <Input label="Phone" value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} required />
                <Input label="Vehicle Registration" value={plateInput} onChange={(e) => setPlateInput(e.target.value)} required />
                <Button type="submit" className="w-full">Submit for Admin Approval</Button>
              </form>
            </Card>
          )}

          {profile && (
            <Card className="dp-profile space-y-4">
              <div><p className="dp-eyebrow">YOUR PROFILE</p><h2 className="dp-panel-title">Partner overview</h2></div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusBadge status={profile.approvalStatus} />
                <StatusBadge status={profile.availabilityStatus} />
              </div>

              <div className="dp-metrics">
                <div className="dp-metric">
                  <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-zp-text-secondary">
                    <MapPin className="h-3 w-3 text-zp-primary" /> Zone
                  </p>
                  <p className="mt-0.5 truncate text-xs font-bold text-zp-text">{safeText(profile.currentArea)}</p>
                </div>
                <div className="dp-metric">
                  <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-zp-text-secondary">
                    <CheckCircle2 className="h-3 w-3 text-zp-success-text" /> Delivered
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-zp-text">{profile.completedDeliveries}</p>
                </div>
                <div className="dp-metric">
                  <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-zp-text-secondary">
                    <Star className="h-3 w-3 text-zp-warning-text" /> Rating
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-zp-text">{profile.ratingAvg.toFixed(1)}</p>
                </div>
              </div>

              {profile.approvalStatus !== 'APPROVED' && (
                <div className="flex items-start gap-2 rounded-xl bg-zp-warning-bg p-3 text-xs text-zp-warning-text">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Admin approval is required before toggling online to receive delivery offers.</span>
                </div>
              )}

              {gpsNotice && (
                <p className="rounded-lg bg-zp-neutral px-3 py-2 text-[11px] text-zp-text-secondary">{gpsNotice}</p>
              )}

              <p className="dp-note">When online, the portal can share your browser location with Zippit if you grant permission. Going offline stops location watching.</p>
              {/* Strict Dev-Only Collapsible GPS Simulator Tools */}
              {import.meta.env.DEV && (
                <div className="border-t border-zp-border pt-2.5">
                  <button
                    type="button"
                    aria-expanded={devDrawerOpen}
                    onClick={() => setDevDrawerOpen((v) => !v)}
                    className="flex w-full items-center justify-between text-xs font-semibold text-zp-text-secondary hover:text-zp-text"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Wrench className="h-3.5 w-3.5 text-zp-primary" /> Developer Tools (Dev Only)
                    </span>
                    {devDrawerOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </button>
                  {devDrawerOpen && (
                    <div className="mt-2.5 space-y-2 rounded-lg bg-zp-bg p-2.5 border border-zp-border">
                      <p className="text-[11px] text-zp-text-secondary">Simulate GPS heartbeat in Hyderabad:</p>
                      <div className="flex flex-wrap gap-1.5">
                        {HYD_SPOTS.map((sp) => (
                          <Button
                            key={sp.area}
                            variant="outline"
                            size="xs"
                            leftIcon={<Navigation className="h-3 w-3 text-zp-primary" />}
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
                                pushToast({ tone: 'info', title: 'Simulated movement toward dropoff' });
                              }}
                            >
                              Simulate movement toward dropoff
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

          <div className="dp-earnings-preview">
            <span className="dp-kicker"><Wallet size={16} /> TOTAL DEMO EARNINGS</span>
            <strong>{profile ? formatInr(totalEarnedPaise) : '—'}</strong>
            <button type="button" onClick={() => setTab('earnings')}>View payout history <ArrowRight size={15} /></button>
          </div>
          </aside>
          <section className="dp-work-area" aria-label="Delivery workspace">
          <Tabs
            className="dp-tabs"
            fullWidth
            ariaLabel="Driver workspace tabs"
            value={tab}
            onChange={(t) => setTab(t)}
            items={[
              { id: 'tasks', label: 'Assignments', count: activeAssignments.length, icon: <Package size={16} /> },
              { id: 'earnings', label: 'Earnings', icon: <Wallet size={16} /> },
              { id: 'support', label: 'Support', count: tickets.length, icon: <Headphones size={16} /> },
            ]}
          />

          {/* Active Assignments ONLY (Completed/Delivered/Cancelled moved to Earnings & History) */}
          {tab === 'tasks' && (
            <div className="dp-tasks">
              <div className="dp-section-heading"><div><h2>Delivery assignments</h2><p>Incoming requests and active deliveries.</p></div><span className="dp-count">{activeAssignments.length} active</span></div>
              {activeAssignments.length === 0 ? (
                <EmptyState
                  icon={<Truck className="h-5 w-5" />}
                  title="No active delivery assignments"
                  description={profile?.approvalStatus !== 'APPROVED' ? 'Administrator approval is required to receive offers.' : profile.availabilityStatus === 'OFFLINE' ? 'Go online when available to receive requests.' : 'New eligible offers will appear here as they arrive.'}
                />
              ) : (
                activeAssignments.map((a) => {
                  const canSeeAddress = ACTIVE_REVEALED_PII_STATES.has(a.status) && (a.addressStatus === undefined || a.addressStatus === 'REVEALED');
                  const busy = busyAssignment !== null;
                  const actionDisabled = busy || profile?.approvalStatus !== 'APPROVED';
                  return (
                    <article key={a.id} className={'dp-assignment' + (a.status === 'OFFERED' ? ' dp-offer' : '')}>
                      <div className="dp-assignment-heading">
                        <div><p className="dp-eyebrow">{a.status === 'OFFERED' ? 'Delivery request' : 'Current delivery'}</p><h3>Order #{a.orderNumber}</h3></div>
                        <StatusBadge status={a.status} />
                      </div>
                      <div className="dp-payout">
                        <div><p>Delivery payout (demo)</p><strong>{formatInr(a.compensationPaise)}</strong></div>
                        {a.status === 'OFFERED' && a.offerExpiresAt && <span><Clock size={15} /> Expires {formatDateTime(a.offerExpiresAt)}</span>}
                      </div>
                      <div className="dp-route" aria-label="Delivery stops">
                        <div className="dp-stop"><span className="dp-stop-icon"><Store size={20} /></span><div><p className="dp-eyebrow">01 · PICK UP</p><strong>{a.storeName}</strong><p>Partner store pickup</p></div></div>
                        <div className="dp-stop"><span className="dp-stop-icon dp-destination"><MapPin size={20} /></span><div>
                          <p className="dp-eyebrow">02 · DROP OFF</p><strong>{a.deliveryArea}{canSeeAddress && a.deliveryLabel ? ' · ' + a.deliveryLabel : ''}</strong>
                          {canSeeAddress && a.deliveryAddressLine ? (
                            <><p>{a.deliveryAddressLine}</p>{typeof a.deliveryLat === 'number' && Number.isFinite(a.deliveryLat) && typeof a.deliveryLng === 'number' && Number.isFinite(a.deliveryLng) && Math.abs(a.deliveryLat) <= 90 && Math.abs(a.deliveryLng) <= 180 && <a className="dp-route-link" href={'https://www.google.com/maps/dir/?api=1&destination=' + a.deliveryLat + ',' + a.deliveryLng} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Open Route in Maps</a>}</>
                          ) : <p className="dp-private"><Lock size={13} /> {a.status === 'OFFERED' ? 'Full address shared upon accepting offer' : 'Address unavailable'}</p>}
                        </div></div>
                      </div>
                      {a.status !== 'OFFERED' && (
                        <ol className="dp-progress" aria-label="Delivery progress">
                          {(['ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const).map((status, index, steps) => (
                            <li key={status} data-done={index <= steps.indexOf(a.status as typeof status)} aria-current={a.status === status ? 'step' : undefined}><span>{index <= steps.indexOf(a.status as typeof status) ? <CheckCircle2 size={15} /> : index + 1}</span><small>{['Accepted', 'Picked up', 'On the way', 'Delivered'][index]}</small></li>
                          ))}
                        </ol>
                      )}
                      {a.status === 'OFFERED' && (
                        <div className="dp-offer-actions">
                          <Button
                            variant="outline"
                            size="lg"
                            disabled={actionDisabled}
                            className="flex-1"
                            onClick={() => setDeclineTarget(a)}
                          >
                            Decline
                          </Button>
                          <Button
                            className="flex-1"
                            size="lg"
                            disabled={actionDisabled}
                            loading={busyAssignment === a.id}
                            onClick={() => void updateAssignment(a.id, () => deliveryApi.acceptOffer(a.id), 'Offer accepted: #' + a.orderNumber)}
                          >
                            Accept Offer
                          </Button>
                        </div>
                      )}

                      {a.status === 'ACCEPTED' && (
                        <Button
                          className="w-full dp-task-button"
                          size="lg"
                          disabled={actionDisabled}
                          loading={busyAssignment === a.id}
                          onClick={() => void updateAssignment(a.id, () => deliveryApi.advanceStatus(a.id, 'PICKED_UP'), 'Order pickup confirmed')}
                        >
                          Confirm Order Picked Up
                        </Button>
                      )}

                      {a.status === 'PICKED_UP' && (
                        <Button
                          className="w-full dp-task-button"
                          size="lg"
                          disabled={actionDisabled}
                          loading={busyAssignment === a.id}
                          onClick={() => void updateAssignment(a.id, () => deliveryApi.advanceStatus(a.id, 'OUT_FOR_DELIVERY'), 'Delivery status updated')}
                        >
                          Start Trip (Out for Delivery)
                        </Button>
                      )}

                      {a.status === 'OUT_FOR_DELIVERY' && (
                        <Button
                          variant="success"
                          className="w-full dp-task-button"
                          size="lg"
                          disabled={actionDisabled}
                          loading={busyAssignment === a.id}
                          leftIcon={<CheckCircle2 className="h-4 w-4" />}
                          onClick={() => void updateAssignment(a.id, () => deliveryApi.advanceStatus(a.id, 'DELIVERED'), 'Delivered #' + a.orderNumber)}
                        >
                          Complete Delivery
                        </Button>
                      )}
                    </article>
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
                  <p className="text-xs font-semibold text-zp-text-secondary">Total Earnings (simulated)</p>
                  <p className="mt-0.5 text-2xl font-extrabold text-zp-success-text">{formatInr(totalEarnedPaise)}</p>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-zp-success-bg text-zp-success-text">
                  <Wallet className="h-5 w-5" />
                </span>
              </Card>

              <Card className="space-y-3">
                <h2 className="text-sm font-bold text-zp-text">
                  Delivery History ({completedAssignments.length})
                </h2>
                {completedAssignments.length === 0 ? (
                  <p className="text-xs text-zp-text-secondary">No completed or archived deliveries yet.</p>
                ) : (
                  <div className="divide-y divide-zp-border">
                    {completedAssignments.map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                        <div>
                          <p className="font-bold text-zp-text">
                            #{a.orderNumber} • {a.storeName}
                          </p>
                          <p className="text-zp-text-secondary">
                            {a.deliveryArea} • {formatDateTime(a.deliveredAt ?? a.createdAt)} • Customer address archived
                          </p>
                        </div>
                        <div className="text-right space-y-1">
                          <p className="font-bold text-zp-success-text">{formatInr(a.compensationPaise)}</p>
                          <StatusBadge status={a.status} showIcon={false} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {earnings.length > 0 && (
                <Card className="space-y-2.5">
                  <h2 className="text-sm font-bold text-zp-text">Payout Ledger</h2>
                  <div className="divide-y divide-zp-border text-xs">
                    {earnings.map((e) => (
                      <div key={e.id} className="flex items-center justify-between py-2">
                        <span className="flex items-center gap-1.5 text-zp-text-secondary">
                          <Clock className="h-3.5 w-3.5" /> Order {e.orderId.slice(0, 8).toUpperCase()} •{' '}
                          {formatDateTime(e.earnedAt ?? e.settledAt)}
                        </span>
                        <span className="font-bold text-zp-text">{formatInr(e.compensationPaise)}</span>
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
                  <h2 className="text-sm font-bold text-zp-text">Fleet Support Request</h2>
                  <Input label="Subject" value={ticketSub} onChange={(e) => setTicketSub(e.target.value)} required />
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-zp-text" htmlFor="dp-tkt-desc">Details</label>
                    <textarea
                      id="dp-tkt-desc"
                      value={ticketBody}
                      onChange={(e) => setTicketBody(e.target.value)}
                      placeholder="Describe dispatch or route issue"
                      rows={3}
                      required
                      className="w-full rounded-lg border border-zp-border px-3 py-2 text-sm text-zp-text"
                    />
                  </div>
                  <Button type="submit" className="w-full">Submit Ticket</Button>
                </form>
              </Card>

              {tickets.length > 0 && (
                <Card className="space-y-2">
                  <h3 className="text-xs font-bold text-zp-text-secondary uppercase">Recent Tickets</h3>
                  {tickets.map((t) => (
                    <div key={t.id} className="flex items-center justify-between border-b border-zp-border py-2 text-xs last:border-0">
                      <span className="font-semibold text-zp-text">{t.ticketNumber}: {t.subject}</span>
                      <StatusBadge status={t.status} />
                    </div>
                  ))}
                </Card>
              )}
            </div>
          )}
          </section>
          </div>
        </main>

        {/* Thumb-Accessible Sticky Bottom Availability Control */}
        {profile && (
          <div className="dp-availability">
            <div className="dp-availability-inner">
              <div className="min-w-0">
                <p className="dp-availability-title"><span className="dp-online-dot" data-online={profile.availabilityStatus !== 'OFFLINE'} />
                  {getStatusMeta(profile.availabilityStatus).label}
                </p>
                <p className="truncate text-[11px] text-zp-text-secondary">
                  {profile.availabilityStatus === 'ON_DELIVERY'
                    ? 'Complete active trip before going offline'
                    : profile.approvalStatus !== 'APPROVED'
                      ? 'Pending administrator approval'
                      : profile.availabilityStatus === 'OFFLINE'
                        ? 'Go online to start receiving orders'
                        : 'Location sharing subject to browser permission'}
                </p>
              </div>
              <Button
                variant={profile.availabilityStatus === 'OFFLINE' ? 'primary' : 'outline'}
                size="lg"
                className="dp-availability-button"
                loading={availabilityBusy}
                disabled={profile.approvalStatus !== 'APPROVED' || profile.availabilityStatus === 'ON_DELIVERY' || busyAssignment !== null}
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
        loading={busyAssignment !== null}
        onClose={() => setDeclineTarget(null)}
        variant="danger"
        title={declineTarget ? `Decline Order #${declineTarget.orderNumber}?` : 'Decline Offer'}
        description="Declining releases the offer so dispatch can look for another eligible partner."
        confirmLabel="Decline Offer"
        onConfirm={async () => {
          if (!declineTarget) return;
          const id = declineTarget.id;
          await updateAssignment(id, () => deliveryApi.declineOffer(id), 'Offer declined');
          setDeclineTarget(null);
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
