import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  ClipboardList,
  Layers,
  Lock,
  LogOut,
  Menu,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  ShieldCheck,
  Store,
  Truck,
  Users,
  Zap,
  Wallet,
  ArrowRight,
} from 'lucide-react';
import {
  AdminApiError,
  adminApi,
  getAdminApiBase,
  getAdminToken,
  refreshAdminSession,
  type AdminAnalyticsPayload,
  type AdminSettlementRow,
  type AdminStoreRow,
  type AdminUser,
} from './lib/api';
import { formatDateTime, formatInr, safeText } from './lib/format';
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
  SearchInput,
  StatusBadge,
  ToastProvider,
  useToast,
  type ColumnDef,
} from './components/ui';

type Tab = 'overview' | 'stores' | 'partners' | 'categories' | 'orders' | 'users' | 'policies' | 'support' | 'audit';

function AdminDashboardApp() {
  const { pushToast } = useToast();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Two-step Auth & TOTP MFA state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const lastAutoSubmittedRef = useRef<string>('');
  const mfaInFlightRef = useRef<boolean>(false);

  // Control plane state
  const [opError, setOpError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [streamState, setStreamState] = useState<StreamConnectionState>('connecting');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const [analytics, setAnalytics] = useState<AdminAnalyticsPayload | null>(null);
  const [stores, setStores] = useState<AdminStoreRow[]>([]);
  const [partners, setPartners] = useState<Awaited<ReturnType<typeof adminApi.getPartners>>['partners']>([]);
  const [categories, setCategories] = useState<Awaited<ReturnType<typeof adminApi.getCategories>>['categories']>([]);
  const [orders, setOrders] = useState<Awaited<ReturnType<typeof adminApi.getOrders>>['orders']>([]);
  const [users, setUsers] = useState<Awaited<ReturnType<typeof adminApi.getUsers>>['users']>([]);
  const [tickets, setTickets] = useState<Awaited<ReturnType<typeof adminApi.getTickets>>['tickets']>([]);
  const [disputes, setDisputes] = useState<Awaited<ReturnType<typeof adminApi.getDisputes>>['disputes']>([]);
  const [auditLogs, setAuditLogs] = useState<Awaited<ReturnType<typeof adminApi.getAuthAuditLogs>>['logs']>([]);

  // Search / Pagination filters
  const [tableSearch, setTableSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  // Fee Policy inputs (in paise / bps with INR live preview)
  const [deliveryFeeInput, setDeliveryFeeInput] = useState('3000');
  const [freeThresholdInput, setFreeThresholdInput] = useState('59900');
  const [platformFeeInput, setPlatformFeeInput] = useState('500');
  const [commissionBpsInput, setCommissionBpsInput] = useState('1000');
  const [policyBusy, setPolicyBusy] = useState(false);

  // Create Category Modal
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catOrder, setCatOrder] = useState('13');

  // Confirmation Dialog target
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    variant?: 'primary' | 'danger';
    run: () => Promise<void>;
  } | null>(null);

  const loadAllDashboardData = useCallback(async () => {
    setLoading(true);
    setOpError(null);
    try {
      const [an, st, pt, ct, od, us, tk, dp, au] = await Promise.all([
        adminApi.getAnalytics(),
        adminApi.getStores(),
        adminApi.getPartners(),
        adminApi.getCategories(),
        adminApi.getOrders({ limit: 200 }),
        adminApi.getUsers(),
        adminApi.getTickets(),
        adminApi.getDisputes(),
        adminApi.getAuthAuditLogs(),
      ]);
      setAnalytics(an);
      setDeliveryFeeInput(String(an.policy.deliveryChargePaise));
      setFreeThresholdInput(String(an.policy.freeDeliveryThresholdPaise));
      setPlatformFeeInput(String(an.policy.platformFeePaise));
      setCommissionBpsInput(String(an.policy.storeCommissionBps));
      setStores(st.stores);
      setPartners(pt.partners);
      setCategories(ct.categories);
      setOrders(od.orders);
      setUsers(us.users);
      setTickets(tk.tickets);
      setDisputes(dp.disputes);
      setAuditLogs(au.logs);
      setLastSyncedAt(new Date());
    } catch (err) {
      setOpError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAdminSession().then((s) => {
      if (s?.user) {
        setUser(s.user);
      }
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadAllDashboardData();
  }, [user, loadAllDashboardData]);

  // Real-time SSE updates on platform order lifecycle
  useEffect(() => {
    if (!user) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    void getAdminApiBase().then((baseUrl) => {
      if (cancelled) return;
      unsubscribe = startAuthenticatedSse({
        url: `${baseUrl}/orders/admin/stream`,
        getToken: getAdminToken,
        onRefreshToken: async () => (await refreshAdminSession())?.accessToken ?? null,
        onStateChange: (s) => setStreamState(s),
        onEvent: (eventName) => {
          setLastSyncedAt(new Date());
          if (eventName === 'order_update') {
            void loadAllDashboardData();
          }
        },
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [user, loadAllDashboardData]);

  function mapSafeAuthError(err: unknown, phase: 'login' | 'mfa'): string {
    if (err instanceof AdminApiError) {
      if (err.status === 429 || err.code === 'RATE_LIMITED') {
        return 'Too many attempts. Please try again later.';
      }
      if (phase === 'login' && (err.status === 401 || err.status === 403)) {
        return 'Invalid email or password.';
      }
      if (phase === 'mfa' && err.code === 'MFA_CODE_REUSED') {
        return 'This verification code has already been used. Wait for the next code.';
      }
      if (phase === 'mfa' && (err.status === 401 || err.status === 403)) {
        return err.code === 'INVALID_MFA_CHALLENGE'
          ? 'Verification session expired. Please sign in again.'
          : 'Invalid authentication code. Please try again.';
      }
    }
    return phase === 'login' ? 'Invalid email or password.' : 'Verification failed. Please try again.';
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await adminApi.loginStep1(email.trim(), password);
      if (res.user.role !== 'ADMIN') {
        setAuthError('Invalid email or password.');
        return;
      }
      if (res.mfaRequired && res.mfaChallengeToken) {
        setMfaChallengeToken(res.mfaChallengeToken);
        lastAutoSubmittedRef.current = '';
      }
    } catch (err) {
      setAuthError(mapSafeAuthError(err, 'login'));
    } finally {
      setAuthBusy(false);
    }
  }

  const submitTotpCode = useCallback(
    async (codeToVerify: string) => {
      if (!mfaChallengeToken || mfaInFlightRef.current) return;
      if (!/^\d{6}$/.test(codeToVerify)) return;
      mfaInFlightRef.current = true;
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await adminApi.verifyMfaStep2(mfaChallengeToken, codeToVerify);
        setUser(res.user);
        setMfaChallengeToken(null);
        setPassword('');
        setTotpCode('');
      } catch (err) {
        setAuthError(mapSafeAuthError(err, 'mfa'));
      } finally {
        mfaInFlightRef.current = false;
        setAuthBusy(false);
      }
    },
    [mfaChallengeToken],
  );

  // Auto-submit once 6 valid digits are entered or pasted
  useEffect(() => {
    if (!mfaChallengeToken || totpCode.length !== 6 || !/^\d{6}$/.test(totpCode)) return;
    if (lastAutoSubmittedRef.current === totpCode) return;
    lastAutoSubmittedRef.current = totpCode;
    void submitTotpCode(totpCode);
  }, [mfaChallengeToken, totpCode, submitTotpCode]);

  const queryLower = tableSearch.trim().toLowerCase();
  const PAGE_SIZE = 12;

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (orderStatusFilter && o.status !== orderStatusFilter) return false;
      if (queryLower && !`${o.orderNumber} ${o.storeName} ${o.deliveryArea} ${o.status}`.toLowerCase().includes(queryLower)) {
        return false;
      }
      return true;
    });
  }, [orders, orderStatusFilter, queryLower]);

  const filteredUsers = useMemo(
    () =>
      queryLower
        ? users.filter((u) => `${u.fullName} ${u.email} ${u.role} ${u.status}`.toLowerCase().includes(queryLower))
        : users,
    [users, queryLower],
  );

  const filteredStores = useMemo(
    () =>
      queryLower
        ? stores.filter((s) => `${s.name} ${s.area} ${s.approvalStatus}`.toLowerCase().includes(queryLower))
        : stores,
    [stores, queryLower],
  );

  const filteredPartners = useMemo(
    () =>
      queryLower
        ? partners.filter((p) => `${p.fullName} ${p.currentArea} ${p.vehicleNumber} ${p.approvalStatus}`.toLowerCase().includes(queryLower))
        : partners,
    [partners, queryLower],
  );

  const filteredAuditLogs = useMemo(
    () =>
      queryLower
        ? auditLogs.filter((l) => `${l.action} ${l.actorId ?? 'SYSTEM'}`.toLowerCase().includes(queryLower))
        : auditLogs,
    [auditLogs, queryLower],
  );

  const navItems: Array<{ id: Tab; label: string; badge?: string | number; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Analytics', icon: BarChart3 },
    { id: 'stores', label: 'Stores', badge: stores.length, icon: Store },
    { id: 'partners', label: 'Partners', badge: partners.length, icon: Truck },
    { id: 'categories', label: 'Categories', badge: categories.length, icon: Layers },
    { id: 'orders', label: 'Orders', badge: orders.length, icon: ClipboardList },
    { id: 'users', label: 'Users', badge: users.length, icon: Users },
    { id: 'policies', label: 'Fees & Settlements', icon: Activity },
    { id: 'support', label: 'Support & Disputes', badge: disputes.length + tickets.length, icon: MessageSquareWarning },
    { id: 'audit', label: 'Security Logs', icon: Lock },
  ];

  // Unauthenticated Two-Step MFA Gate
  if (!user) {
    return (
      <div className="ad-login">
        <section className="ad-login-brand" aria-label="Zippit administration">
          <div className="ad-brand"><span className="ad-mark"><Zap size={24} fill="currentColor" aria-hidden="true" /></span><span className="ad-wordmark">zippit</span><small>Administration</small></div>
          <div className="ad-login-copy"><p className="ad-kicker">PLATFORM OPERATIONS</p><h2>One workspace.<br />Every local operation.</h2><p>Oversee merchant approvals, delivery operations, commerce records and platform security.</p>
          <div className="ad-login-security"><ShieldCheck size={26} aria-hidden="true" /><div><strong>Restricted administrator access</strong><p>Credentials and authenticator verification required.</p></div></div></div>
          <p className="ad-login-foot">Zippit · Everything at your doorstep.</p>
        </section>
        <div className="ad-login-panel">
          <Card className="ad-login-card space-y-5" padding="lg">
            <div className="ad-login-title"><p className="ad-eyebrow">{mfaChallengeToken ? 'STEP 2 OF 2 · VERIFICATION' : 'STEP 1 OF 2 · SIGN IN'}</p><h1>ZIPPIT Admin Control Plane</h1><p>Mandatory Two-Factor TOTP Authentication</p></div>

          {authError && (
            <div
              role="alert"
              className="rounded-xl border border-zp-error-border bg-zp-error-bg px-3.5 py-2.5 text-xs font-medium text-zp-error-text"
            >
              {authError}
            </div>
          )}

          {!mfaChallengeToken ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <Input
                id="adm-email"
                label="Administrator Email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
              />
              <Input
                id="adm-pw"
                label="Password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button type="submit" loading={authBusy} disabled={authBusy} className="w-full" size="lg">
                {authBusy ? 'Verifying Credentials...' : 'Verify Credentials'}
              </Button>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitTotpCode(totpCode);
              }}
              className="space-y-4"
            >
              <div className="rounded-xl border border-zp-brand-border bg-zp-tint px-3.5 py-2.5 text-xs font-medium text-zp-primary-deep">
                Enter the 6-digit verification code from your authenticator app. Verification submits automatically once all 6 digits are entered.
              </div>
              <Input
                id="adm-totp"
                label="6-Digit Verification Code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                autoFocus
                disabled={authBusy}
                value={totpCode}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
                  if (digitsOnly !== totpCode) lastAutoSubmittedRef.current = '';
                  setTotpCode(digitsOnly);
                }}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
                  if (pasted) {
                    e.preventDefault();
                    lastAutoSubmittedRef.current = '';
                    setTotpCode(pasted);
                  }
                }}
                placeholder="000000"
                className="text-center font-mono text-xl font-bold tracking-[0.35em]"
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={authBusy}
                  leftIcon={<ArrowLeft className="h-4 w-4" />}
                  onClick={() => {
                    setMfaChallengeToken(null);
                    setTotpCode('');
                    setAuthError(null);
                    lastAutoSubmittedRef.current = '';
                  }}
                >
                  Back
                </Button>
                <Button type="submit" loading={authBusy} disabled={authBusy || totpCode.length !== 6} className="flex-1">
                  {authBusy ? 'Verifying Code...' : 'Complete MFA Sign In'}
                </Button>
              </div>
            </form>
          )}
          </Card>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <>
      <div className="ad-sidebar-brand"><div className="ad-brand"><span className="ad-mark"><Zap size={22} fill="currentColor" aria-hidden="true" /></span><span className="ad-wordmark">zippit</span></div><p>ADMIN CONSOLE</p></div>
      <div className="ad-sidebar-user"><ShieldCheck size={18} aria-hidden="true" /><div><strong>{user.fullName}</strong><small>{user.email}</small></div></div>
      <p className="ad-nav-caption">WORKSPACE</p>
      <nav aria-label="Admin sections" className="ad-nav">
        {navItems.map((n) => {
          const Icon = n.icon;
          const active = tab === n.id;
          return (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                setTab(n.id);
                setTableSearch('');
                setOrderStatusFilter('');
                setPage(1);
                setMobileNavOpen(false);
              }}
              aria-current={active ? "page" : undefined}
              className={`ad-nav-item ${
                active ? 'ad-nav-active' : ''
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" />
                <span>{n.label}</span>
              </span>
              {n.badge !== undefined && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    active ? 'bg-zp-primary/10 text-zp-primary' : 'bg-zp-neutral text-zp-text-secondary'
                  }`}
                >
                  {n.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="border-t border-zp-border p-3">
        <Button
          variant="danger"
          size="sm"
          className="w-full"
          leftIcon={<LogOut className="h-3.5 w-3.5" />}
          onClick={async () => {
            await adminApi.logout();
            setUser(null);
            setAnalytics(null); setStores([]); setPartners([]); setCategories([]); setOrders([]); setUsers([]); setTickets([]); setDisputes([]); setAuditLogs([]);
            setConfirmAction(null); setNewCatOpen(false); setMobileNavOpen(false); setOpError(null); setTab('overview'); setTableSearch(''); setPage(1);
          }}
        >
          Sign Out
        </Button>
      </div>
    </>
  );

  const settlementColumns: Array<ColumnDef<AdminSettlementRow>> = [
    { key: 'order', header: 'Order', render: (st) => <span className="font-mono font-semibold">{st.orderId.slice(0, 8).toUpperCase()}</span> },
    { key: 'gross', header: 'Gross Subtotal', render: (st) => formatInr(st.grossSubtotalPaise) },
    { key: 'comm', header: 'Commission', render: (st) => <span className="text-zp-error-text">-{formatInr(st.commissionPaise)}</span> },
    { key: 'net', header: 'Net Settled', render: (st) => <span className="font-bold text-zp-success-text">{formatInr(st.netSettlementPaise)}</span> },
    { key: 'status', header: 'Status', render: (st) => <StatusBadge status={st.status} /> },
  ];

  const activeNavLabel = navItems.find((n) => n.id === tab)?.label ?? 'Dashboard';

  return (
    <div className="ad-app">
      <aside className="ad-sidebar hidden lg:flex">
        {sidebarContent}
      </aside>

      <Drawer open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} title="ZIPPIT Admin" side="left" size="sm">
        <div className="flex h-full flex-col">{sidebarContent}</div>
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="ad-header">
          <div className="flex items-center gap-3">
            <div className="lg:hidden">
              <IconButton label="Open admin menu" onClick={() => setMobileNavOpen(true)}>
                <Menu className="h-4 w-4" />
              </IconButton>
            </div>
            <div><p className="ad-eyebrow">ZIPPIT / ADMINISTRATION</p><h1>{activeNavLabel}</h1></div>
          </div>
          <div className="flex items-center gap-2.5">
            <ConnectionIndicator state={streamState} lastSyncedAt={lastSyncedAt} />
            <Button
              variant="outline"
              size="sm"
              loading={loading}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void loadAllDashboardData()}
            >
              Sync
            </Button>
          </div>
        </header>

        <main className="ad-main space-y-5">
          {opError && <ErrorState message={opError} onRetry={() => void loadAllDashboardData()} />}

          {tab === "overview" && !analytics && !opError && <Card><p role="status" className="text-sm text-zp-text-secondary">Loading platform records…</p></Card>}
          {/* Analytics Overview */}
          {tab === 'overview' && analytics && (
            <div className="space-y-5">
              <div className="ad-overview-title"><div><p className="ad-eyebrow">MARKETPLACE OVERVIEW</p><h2>Commerce performance</h2><p>Recorded transactions, partner operations and approvals.</p></div><span className="ad-demo">Simulated payments</span></div>
              <div className="ad-kpis">
                <Card className="ad-kpi">
                  <span className="ad-kpi-icon"><BarChart3 size={19} aria-hidden="true" /></span>
                  <p className="text-xs font-semibold text-zp-text-secondary">Gross Merchandise Volume</p>
                  <p className="mt-1 text-2xl font-extrabold text-zp-text">
                    {formatInr(analytics.summary.totalGrossMerchandisePaise)}
                  </p>
                  <p className="mt-1 text-[11px] text-zp-text-secondary">
                    {analytics.summary.succeededCount} succeeded / {analytics.summary.totalTransactions} transactions
                  </p>
                </Card>
                <Card className="ad-kpi ad-kpi-revenue">
                  <span className="ad-kpi-icon"><Wallet size={19} aria-hidden="true" /></span>
                  <p className="text-xs font-semibold text-zp-text-secondary">Platform Gross Revenue</p>
                  <p className="mt-1 text-2xl font-extrabold text-zp-primary">
                    {formatInr(analytics.summary.totalPlatformGrossRevenuePaise)}
                  </p>
                  <p className="mt-1 text-[11px] text-zp-text-secondary">
                    Commission + platform fees (net of waivers)
                  </p>
                </Card>
                <Card className="ad-kpi">
                  <span className="ad-kpi-icon"><Store size={19} aria-hidden="true" /></span>
                  <p className="text-xs font-semibold text-zp-text-secondary">Store Net Settlements</p>
                  <p className="mt-1 text-2xl font-extrabold text-zp-success-text">
                    {formatInr(analytics.summary.totalStoreNetSettlementPaise)}
                  </p>
                  <p className="mt-1 text-[11px] text-zp-text-secondary">
                    {analytics.settlements.length} settled store payouts
                  </p>
                </Card>
                <Card className="ad-kpi">
                  <span className="ad-kpi-icon"><ClipboardList size={19} aria-hidden="true" /></span>
                  <p className="text-xs font-semibold text-zp-text-secondary">Pending Approvals</p>
                  <p className="mt-1 text-2xl font-extrabold text-zp-text">
                    {partners.filter((p) => p.approvalStatus === 'PENDING_APPROVAL').length +
                      stores.filter((s) => s.approvalStatus === 'PENDING_APPROVAL').length}
                  </p>
                  <p className="mt-1 text-[11px] text-zp-text-secondary">
                    Delivery Partner Payouts: {formatInr(analytics.summary.totalPartnerCompensationPaise)}
                  </p>
                </Card>
              </div>

              <div className="ad-operational-grid">
                <Card className="space-y-4"><div className="ad-section-heading"><div><h2>Partner operations</h2><p>Current records returned by the API</p></div></div>
                  {([{ id: 'stores', label: 'Approved stores', value: stores.filter(s => s.approvalStatus === 'APPROVED').length, total: stores.length }, { id: 'partners', label: 'Approved delivery partners', value: partners.filter(p => p.approvalStatus === 'APPROVED').length, total: partners.length }] as const).map(row => <div className="ad-operation-row" key={row.id}><div><span>{row.label}</span><strong>{row.value} / {row.total}</strong></div><div className="ad-meter" role="img" aria-label={row.value + ' of ' + row.total + ' approved'}><span style={{ width: (row.total ? row.value / row.total * 100 : 0) + '%' }} /></div><button type="button" onClick={() => { setTab(row.id); setTableSearch(''); setPage(1); }}>Manage <ArrowRight size={14} /></button></div>)}
                </Card>
                <Card className="space-y-4"><div className="ad-section-heading"><div><h2>Payment outcomes</h2><p>Simulated transaction summary</p></div></div>
                  {([{ label: 'Succeeded', value: analytics.summary.succeededCount, tone: 'success' }, { label: 'Failed', value: analytics.summary.failedCount, tone: 'error' }, { label: 'Refunded', value: analytics.summary.refundedCount, tone: 'neutral' }] as const).map(row => <div className="ad-operation-row" key={row.label}><div><span>{row.label}</span><strong>{row.value}</strong></div><div className={'ad-meter ad-meter-' + row.tone} role="img" aria-label={row.value + ' ' + row.label}><span style={{ width: (analytics.summary.totalTransactions ? Math.min(100, row.value / analytics.summary.totalTransactions * 100) : 0) + '%' }} /></div></div>)}
                </Card>
              </div>
              <div className="space-y-3">
                <div className="ad-section-heading"><div><h2>Recent Simulated Payment Transactions</h2><p>Latest records returned by the payment service</p></div></div>
                <DataTable
                  rows={analytics.transactions.slice(0, 10)}
                  rowKey={(tx) => tx.id}
                  emptyTitle="No payment transactions yet"
                  columns={[
                    { key: 'order', header: 'Order ID', render: (t) => <span className="font-mono font-semibold">{t.orderId.slice(0, 8).toUpperCase()}</span> },
                    { key: 'method', header: 'Method', render: (t) => <StatusBadge status={t.method} showIcon={false} /> },
                    { key: 'total', header: 'Customer Total', render: (t) => <span className="font-bold">{formatInr(t.customerTotalPaise)}</span> },
                    { key: 'storeNet', header: 'Store Net', render: (t) => formatInr(t.storeNetSettlementPaise) },
                    { key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.status} /> },
                    { key: 'time', header: 'Timestamp', render: (t) => formatDateTime(t.createdAt) },
                  ]}
                />
              </div>
            </div>
          )}

          {/* Stores Management */}
          {tab === 'stores' && (
            <div className="space-y-4">
              <SearchInput
                aria-label="Search partner stores"
                placeholder="Search store name, area, or status..."
                value={tableSearch}
                onClear={() => setTableSearch('')}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
              />
              <DataTable
                rows={filteredStores.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                rowKey={(s) => s.id}
                emptyTitle="No stores matched"
                pagination={{ page, pageSize: PAGE_SIZE, total: filteredStores.length, onPageChange: setPage }}
                columns={[
                  { key: 'name', header: 'Store Name', render: (s) => <span className="font-bold text-zp-text">{s.name}</span> },
                  { key: 'area', header: 'Neighborhood', render: (s) => safeText(s.area) },
                  {
                    key: 'hours',
                    header: 'Operating Hours',
                    render: (s) => `${safeText(s.openingTime, '07:00')}–${safeText(s.closingTime, '22:00')}`,
                  },
                  { key: 'open', header: 'Availability', render: (s) => <StatusBadge status={s.isOpen ? 'OPEN' : 'CLOSED'} /> },
                  { key: 'approval', header: 'Approval', render: (s) => <StatusBadge status={s.approvalStatus} /> },
                  {
                    key: 'actions',
                    header: 'Actions',
                    render: (s) => (
                      <div className="flex gap-1.5">
                        {s.approvalStatus !== 'APPROVED' && (
                          <Button
                            size="xs"
                            onClick={async () => {
                              await adminApi.reviewStore(s.id, 'APPROVED');
                              pushToast({ tone: 'success', title: `Approved ${s.name}` });
                              await loadAllDashboardData();
                            }}
                          >
                            Approve
                          </Button>
                        )}
                        {s.approvalStatus !== 'SUSPENDED' && (
                          <Button
                            variant="danger"
                            size="xs"
                            onClick={() =>
                              setConfirmAction({
                                title: `Suspend ${s.name}?`,
                                description: 'Suspended stores immediately close and stop appearing to Hyderabad customers.',
                                confirmLabel: 'Suspend Store',
                                variant: 'danger',
                                run: async () => {
                                  await adminApi.reviewStore(s.id, 'SUSPENDED', 'Admin policy suspension');
                                  await loadAllDashboardData();
                                },
                              })
                            }
                          >
                            Suspend
                          </Button>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {/* Delivery Partners Management */}
          {tab === 'partners' && (
            <div className="space-y-4">
              <SearchInput
                aria-label="Search fleet partners"
                placeholder="Search partner name, vehicle number, or area..."
                value={tableSearch}
                onClear={() => setTableSearch('')}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
              />
              <DataTable
                rows={filteredPartners.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                rowKey={(p) => p.id}
                emptyTitle="No delivery partners matched"
                pagination={{ page, pageSize: PAGE_SIZE, total: filteredPartners.length, onPageChange: setPage }}
                columns={[
                  { key: 'name', header: 'Partner', render: (p) => <span className="font-bold">{p.fullName}</span> },
                  { key: 'area', header: 'Current Area', render: (p) => safeText(p.currentArea) },
                  {
                    key: 'vehicle',
                    header: 'Vehicle',
                    render: (p) => `${p.vehicleType.replace('_', ' ')} (${p.vehicleNumber})`,
                  },
                  { key: 'avail', header: 'Availability', render: (p) => <StatusBadge status={p.availabilityStatus} /> },
                  { key: 'approval', header: 'Approval', render: (p) => <StatusBadge status={p.approvalStatus} /> },
                  {
                    key: 'actions',
                    header: 'Actions',
                    render: (p) => (
                      <div className="flex gap-1.5">
                        {p.approvalStatus !== 'APPROVED' && (
                          <Button
                            size="xs"
                            onClick={async () => {
                              await adminApi.reviewPartner(p.id, 'APPROVED');
                              pushToast({ tone: 'success', title: `Approved ${p.fullName}` });
                              await loadAllDashboardData();
                            }}
                          >
                            Approve
                          </Button>
                        )}
                        {p.approvalStatus !== 'SUSPENDED' && (
                          <Button
                            variant="danger"
                            size="xs"
                            onClick={() =>
                              setConfirmAction({
                                title: `Suspend ${p.fullName}?`,
                                description: 'Partner will immediately move offline and stop receiving delivery offers.',
                                confirmLabel: 'Suspend Partner',
                                variant: 'danger',
                                run: async () => {
                                  await adminApi.reviewPartner(p.id, 'SUSPENDED');
                                  await loadAllDashboardData();
                                },
                              })
                            }
                          >
                            Suspend
                          </Button>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {/* Product Categories Management */}
          {tab === 'categories' && (
            <div className="space-y-4">
              <div className="flex justify-end">
                <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setNewCatOpen(true)}>
                  Add Category
                </Button>
              </div>
              <DataTable
                rows={categories}
                rowKey={(c) => c.id}
                emptyTitle="No categories configured"
                columns={[
                  { key: 'order', header: 'Order', render: (c) => c.sortOrder },
                  { key: 'name', header: 'Category', render: (c) => <span className="font-bold">{c.name}</span> },
                  { key: 'slug', header: 'Slug', render: (c) => <span className="font-mono text-zp-text-secondary">{c.slug}</span> },
                  { key: 'active', header: 'Status', render: (c) => <StatusBadge status={c.isActive ? 'ACTIVE' : 'OFFLINE'} label={c.isActive ? 'Enabled' : 'Disabled'} /> },
                  {
                    key: 'toggle',
                    header: 'Action',
                    render: (c) => (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={async () => {
                          await adminApi.toggleCategory(c.id, !c.isActive);
                          await loadAllDashboardData();
                        }}
                      >
                        {c.isActive ? 'Disable' : 'Enable'}
                      </Button>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {/* Platform Orders */}
          {tab === 'orders' && (
            <div className="space-y-4">
              <Card padding="sm" className="flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[220px]">
                  <SearchInput
                    aria-label="Search platform orders"
                    placeholder="Search order #, store, or neighborhood..."
                    value={tableSearch}
                    onClear={() => setTableSearch('')}
                    onChange={(e) => {
                      setTableSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
                <select
                  aria-label="Filter order status"
                  value={orderStatusFilter}
                  onChange={(e) => {
                    setOrderStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-lg border border-zp-border bg-white px-3 py-2 text-xs font-semibold text-zp-text"
                >
                  <option value="">All Statuses</option>
                  <option value="PENDING_STORE_CONFIRMATION">Awaiting Store Confirm</option>
                  <option value="CONFIRMED">Confirmed</option>
                  <option value="PREPARING">Preparing</option>
                  <option value="OUT_FOR_DELIVERY">Out for Delivery</option>
                  <option value="DELIVERED">Delivered</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </Card>

              <DataTable
                rows={filteredOrders.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                rowKey={(o) => o.id}
                emptyTitle="No matching platform orders"
                pagination={{ page, pageSize: PAGE_SIZE, total: filteredOrders.length, onPageChange: setPage }}
                columns={[
                  { key: 'order', header: 'Order #', render: (o) => <span className="font-bold">{o.orderNumber}</span> },
                  { key: 'store', header: 'Store', render: (o) => o.storeName },
                  { key: 'area', header: 'Area', render: (o) => o.deliveryArea },
                  { key: 'total', header: 'Total', render: (o) => <span className="font-bold">{formatInr(o.totalPaise)}</span> },
                  { key: 'status', header: 'Status', render: (o) => <StatusBadge status={o.status} /> },
                  { key: 'created', header: 'Placed At', render: (o) => formatDateTime(o.createdAt) },
                ]}
              />
            </div>
          )}

          {/* Platform Accounts */}
          {tab === 'users' && (
            <div className="space-y-4">
              <SearchInput
                aria-label="Search accounts"
                placeholder="Search full name, email, or role..."
                value={tableSearch}
                onClear={() => setTableSearch('')}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
              />
              <DataTable
                rows={filteredUsers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                rowKey={(u) => u.id}
                emptyTitle="No user accounts matched"
                pagination={{ page, pageSize: PAGE_SIZE, total: filteredUsers.length, onPageChange: setPage }}
                columns={[
                  { key: 'name', header: 'Full Name', render: (u) => <span className="font-bold">{u.fullName}</span> },
                  { key: 'email', header: 'Email', render: (u) => u.email },
                  { key: 'role', header: 'Role', render: (u) => <StatusBadge status={u.role} showIcon={false} /> },
                  { key: 'status', header: 'Status', render: (u) => <StatusBadge status={u.status} /> },
                  {
                    key: 'action',
                    header: 'Action',
                    render: (u) =>
                      u.role !== 'ADMIN' ? (
                        <Button
                          variant={u.status === 'SUSPENDED' ? 'outline' : 'danger'}
                          size="xs"
                          onClick={async () => {
                            await adminApi.updateUserStatus(
                              u.id,
                              u.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED',
                              'Admin console status update',
                            );
                            await loadAllDashboardData();
                          }}
                        >
                          {u.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                        </Button>
                      ) : (
                        <span className="text-[11px] text-zp-text-secondary">Protected</span>
                      ),
                  },
                ]}
              />
            </div>
          )}

          {/* Policies & Settlements */}
          {tab === 'policies' && analytics && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setPolicyBusy(true);
                    try {
                      await adminApi.updateFeePolicy({
                        deliveryChargePaise: Number(deliveryFeeInput),
                        freeDeliveryThresholdPaise: Number(freeThresholdInput),
                        platformFeePaise: Number(platformFeeInput),
                        storeCommissionBps: Number(commissionBpsInput),
                      });
                      pushToast({ tone: 'success', title: 'Platform fee & delivery threshold updated' });
                      await loadAllDashboardData();
                    } catch (err) {
                      pushToast({ tone: 'error', title: (err as Error).message });
                    } finally {
                      setPolicyBusy(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <h2 className="text-base font-bold text-zp-text">Platform Fee & Commission Policy</h2>
                  <Input
                    label="Standard Delivery Charge (Paise)"
                    hint={`Equivalent: ${formatInr(Number(deliveryFeeInput) || 0)}`}
                    type="number"
                    min={0}
                    max={50000}
                    value={deliveryFeeInput}
                    onChange={(e) => setDeliveryFeeInput(e.target.value)}
                  />
                  <Input
                    label="Free Delivery Order Threshold (Paise — 0 disables waiver)"
                    hint={`Equivalent: ${Number(freeThresholdInput) > 0 ? `${formatInr(Number(freeThresholdInput))} minimum cart` : 'Disabled'}`}
                    type="number"
                    min={0}
                    max={500000}
                    value={freeThresholdInput}
                    onChange={(e) => setFreeThresholdInput(e.target.value)}
                  />
                  <Input
                    label="Platform Fee (Paise)"
                    hint={`Equivalent: ${formatInr(Number(platformFeeInput) || 0)}`}
                    type="number"
                    min={0}
                    max={20000}
                    value={platformFeeInput}
                    onChange={(e) => setPlatformFeeInput(e.target.value)}
                  />
                  <Input
                    label="Store Commission (Basis Points — 1000 = 10%)"
                    hint={`${((Number(commissionBpsInput) || 0) / 100).toFixed(2)}% per order`}
                    type="number"
                    min={0}
                    max={5000}
                    value={commissionBpsInput}
                    onChange={(e) => setCommissionBpsInput(e.target.value)}
                  />
                  <Button type="submit" loading={policyBusy}>
                    Save Fee Policy
                  </Button>
                </form>
              </Card>

              <div className="space-y-3">
                <h2 className="text-base font-bold text-zp-text">
                  Recent Store Settlements ({analytics.settlements.length})
                </h2>
                <DataTable
                  rows={analytics.settlements.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                  columns={settlementColumns}
                  rowKey={(s) => s.id}
                  emptyTitle="No store settlements recorded"
                  pagination={{ page, pageSize: PAGE_SIZE, total: analytics.settlements.length, onPageChange: setPage }}
                />
              </div>
            </div>
          )}

          {/* Support & Disputes */}
          {tab === 'support' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="space-y-3">
                <h2 className="text-sm font-bold text-zp-text">Order Disputes ({disputes.length})</h2>
                {disputes.length === 0 ? (
                  <EmptyState title="No disputes open" />
                ) : (
                  <div className="space-y-2.5">
                    {disputes.map((d) => (
                      <div key={d.id} className="rounded-xl border border-zp-border p-3 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-zp-text">
                            {d.disputeNumber} ({d.category})
                          </span>
                          <StatusBadge status={d.status} />
                        </div>
                        <p className="text-zp-text-secondary">Requested Refund: {formatInr(d.requestedRefundPaise)}</p>
                        {(d.status === 'OPEN' || d.status === 'UNDER_REVIEW') && (
                          <div className="flex gap-2">
                            <Button
                              size="xs"
                              onClick={async () => {
                                await adminApi.resolveDispute(
                                  d.id,
                                  'RESOLVED_REFUND_APPROVED',
                                  d.requestedRefundPaise || 5000,
                                  'Approved by administrator',
                                );
                                await loadAllDashboardData();
                              }}
                            >
                              Approve Full Refund
                            </Button>
                            <Button
                              variant="danger"
                              size="xs"
                              onClick={async () => {
                                await adminApi.resolveDispute(d.id, 'REJECTED', 0, 'Insufficient evidence');
                                await loadAllDashboardData();
                              }}
                            >
                              Reject
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="space-y-3">
                <h2 className="text-sm font-bold text-zp-text">Support Tickets ({tickets.length})</h2>
                {tickets.length === 0 ? (
                  <EmptyState title="No open support tickets" />
                ) : (
                  <div className="space-y-2.5">
                    {tickets.map((t) => (
                      <div key={t.id} className="rounded-xl border border-zp-border p-3 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-zp-text">
                            {t.ticketNumber}: {t.subject}
                          </span>
                          <StatusBadge status={t.status === 'OPEN' ? 'OPEN_TICKET' : t.status} />
                        </div>
                        {t.status !== 'RESOLVED' && t.status !== 'CLOSED' && (
                          <Button
                            size="xs"
                            onClick={async () => {
                              await adminApi.resolveTicket(t.id, 'RESOLVED', 'Resolved by platform admin');
                              await loadAllDashboardData();
                            }}
                          >
                            Mark Resolved
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* Security Audit Logs */}
          {tab === 'audit' && (
            <div className="space-y-4">
              <SearchInput
                aria-label="Search security audit logs"
                placeholder="Search event action or actor ID..."
                value={tableSearch}
                onClear={() => setTableSearch('')}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
              />
              <DataTable
                rows={filteredAuditLogs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                rowKey={(l) => l.id}
                emptyTitle="No security audit records matched"
                pagination={{ page, pageSize: PAGE_SIZE, total: filteredAuditLogs.length, onPageChange: setPage }}
                columns={[
                  { key: 'action', header: 'Security Event', render: (l) => <span className="font-bold">{l.action}</span> },
                  { key: 'actor', header: 'Actor', render: (l) => <span className="font-mono">{l.actorId ?? 'SYSTEM'}</span> },
                  { key: 'ip', header: 'Source IP', render: (l) => safeText(l.ipAddress) },
                  { key: 'time', header: 'Timestamp (IST)', render: (l) => formatDateTime(l.createdAt) },
                ]}
              />
            </div>
          )}
        </main>
      </div>

      {/* Add Category Modal */}
      <Modal open={newCatOpen} onClose={() => setNewCatOpen(false)} title="Create Product Category" size="sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await adminApi.createCategory({
              name: catName.trim(),
              slug: catSlug.trim().toLowerCase(),
              description: catDesc.trim(),
              imageUrl: '/assets/categories/home-grocery.png',
              sortOrder: Number(catOrder) || 13,
            });
            setNewCatOpen(false);
            setCatName('');
            setCatSlug('');
            setCatDesc('');
            pushToast({ tone: 'success', title: 'Category created' });
            await loadAllDashboardData();
          }}
          className="space-y-3"
        >
          <Input label="Category Name" value={catName} onChange={(e) => setCatName(e.target.value)} required />
          <Input
            label="URL Slug"
            value={catSlug}
            onChange={(e) => setCatSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
            placeholder="organic-staples"
            required
          />
          <Input label="Description" value={catDesc} onChange={(e) => setCatDesc(e.target.value)} required />
          <Input label="Display Order" type="number" min={1} max={999} value={catOrder} onChange={(e) => setCatOrder(e.target.value)} required />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setNewCatOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm">Create Category</Button>
          </div>
        </form>
      </Modal>

      <ConfirmationDialog
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={confirmAction?.title ?? 'Confirm Action'}
        description={confirmAction?.description ?? ''}
        confirmLabel={confirmAction?.confirmLabel ?? 'Confirm'}
        variant={confirmAction?.variant ?? 'primary'}
        onConfirm={async () => {
          if (!confirmAction) return;
          const run = confirmAction.run;
          setConfirmAction(null);
          await run();
        }}
      />
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <AdminDashboardApp />
    </ToastProvider>
  );
}

export default App;
