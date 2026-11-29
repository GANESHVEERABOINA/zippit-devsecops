import { useEffect, useState } from 'react';
import { Bell, FileText, HelpCircle, Info, LogOut, MapPin, Package, Shield, User as UserIcon } from 'lucide-react';
import { api, type AuthUser, type CustomerAddress } from '../lib/api';
import { Button, Drawer, Input, Modal, Select } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  onAuthenticated: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
  addresses: CustomerAddress[];
  onAddressesUpdated: () => Promise<void>;
  onSelectSection: (section: 'orders' | 'notifications' | 'support' | 'about' | 'terms') => void;
}

export function AccountMenuDrawer({
  open,
  onClose,
  user,
  onAuthenticated,
  onLogout,
  addresses,
  onAddressesUpdated,
  onSelectSection,
}: Props) {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAddAddress, setShowAddAddress] = useState(false);
  const [newLabel, setNewLabel] = useState('Home');
  const [newArea, setNewArea] = useState('Ameerpet');
  const [newLine, setNewLine] = useState('');
  const [addressPhone, setAddressPhone] = useState('');

  useEffect(() => {
    if (!open) { setPassword(''); setError(null); }
  }, [open]);

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.login(email.trim(), password);
      onAuthenticated(res.user);
      setPassword('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.register({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        password,
      });
      const res = await api.login(email.trim(), password);
      onAuthenticated(res.user);
      setPassword('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateAddress(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      const coords =
        newArea === 'SR Nagar'
          ? { lat: 17.4446, lng: 78.4455 }
          : newArea === 'Punjagutta'
            ? { lat: 17.4256, lng: 78.4512 }
            : { lat: 17.4375, lng: 78.4483 };
      await api.createAddress({
        label: newLabel,
        recipientName: user.fullName,
        phone: addressPhone.trim(),
        addressLine1: newLine,
        areaName: newArea,
        city: 'Hyderabad',
        pincode: newArea === 'SR Nagar' ? '500038' : newArea === 'Punjagutta' ? '500082' : '500016',
        latitude: coords.lat,
        longitude: coords.lng,
        isDefault: addresses.length === 0,
      });
      setNewLine('');
      setShowAddAddress(false);
      await onAddressesUpdated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!user) return (
    <Modal open={open} onClose={onClose} title="Welcome to Zippit" size="wide" className="zp-auth-modal">
      <div className="zp-auth-layout">
        <div className="zp-auth-brand">
          <strong className="zp-auth-wordmark">zippit</strong>
          <h2>Everything at<br />your doorstep.</h2>
          <p>Discover everyday essentials from your neighbourhood stores.</p>
          <img src="/assets/categories/home-grocery.png" alt="" />
        </div>
        <div className="zp-auth-form">
          <h2>{authTab === 'login' ? 'Welcome back' : 'Create your Zippit account'}</h2>
          <p>{authTab === 'login' ? 'Sign in to shop and track your orders.' : 'Start shopping from local partner stores.'}</p>
          {error && <div role="alert" className="rounded-lg border border-zp-error-border bg-zp-error-bg p-3 text-sm text-zp-error-text">{error}</div>}
            <div className="flex rounded-lg border border-zp-border bg-zp-bg p-1">
              <button
                type="button"
                onClick={() => setAuthTab('login')}
                className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                  authTab === 'login' ? 'bg-white text-zp-primary shadow-xs' : 'text-zp-text-secondary'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('register')}
                className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                  authTab === 'register' ? 'bg-white text-zp-primary shadow-xs' : 'text-zp-text-secondary'
                }`}
              >
                Create Account
              </button>
            </div>

            {authTab === 'login' ? (
              <form onSubmit={handleLoginSubmit} className="space-y-3">
                <Input
                  id="cust-email"
                  label="Email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                />
                <Input
                  id="cust-pw"
                  label="Password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <Button type="submit" loading={busy} className="w-full">
                  {busy ? 'Signing In...' : 'Sign In'}
                </Button>

              </form>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="space-y-3">
                <Input id="reg-name" label="Full Name" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
                <Input id="reg-email" label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                <Input id="reg-phone" label="Phone (optional)" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+919849012345" />
                <Input id="reg-pw" label="Password (8+ chars)" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
                <Button type="submit" loading={busy} className="w-full">
                  Register Account
                </Button>
              </form>
            )}

          <p className="zp-auth-terms">By continuing, you agree to our <button type="button" onClick={() => { onSelectSection('terms'); onClose(); }}>Terms &amp; Privacy Policy</button>.</p>
        </div>
      </div>
    </Modal>
  );

  return (
    <Drawer
      open={open}
      onClose={onClose}
      side="left"
      size="sm"
      title={user ? user.fullName : 'Welcome to ZIPPIT'}
      subtitle={user ? user.email : 'Hyderabad Hyperlocal Delivery'}
    >
      <div className="space-y-4">
        {error && (
          <div role="alert" className="rounded-xl border border-zp-error-border bg-zp-error-bg px-3 py-2 text-xs font-medium text-zp-error-text">
            {error}
          </div>
        )}

          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-zp-border bg-white p-3.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zp-tint text-zp-primary-deep">
                <UserIcon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-zp-text">{user.fullName}</p>
                <p className="truncate text-xs text-zp-text-secondary">{user.email}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {[
                { label: 'My Orders', icon: Package, action: () => { onSelectSection('orders'); onClose(); } },
                { label: 'Notifications', icon: Bell, action: () => { onSelectSection('notifications'); onClose(); } },
                { label: 'Help & Support', icon: HelpCircle, action: () => { onSelectSection('support'); onClose(); } },
                { label: `Addresses (${addresses.length})`, icon: MapPin, action: () => setShowAddAddress((v) => !v) },
              ].map((tile) => {
                const Icon = tile.icon;
                return (
                  <button
                    key={tile.label}
                    type="button"
                    onClick={tile.action}
                    className="flex flex-col items-start gap-2 rounded-xl border border-zp-border bg-white p-3.5 text-left transition-colors hover:border-zp-primary"
                  >
                    <Icon className="h-4 w-4 text-zp-primary" />
                    <span className="text-xs font-semibold text-zp-text">{tile.label}</span>
                  </button>
                );
              })}
            </div>

            {showAddAddress && (
              <form onSubmit={handleCreateAddress} className="rounded-xl border border-zp-border bg-white p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-zp-text">Add Hyderabad Address</p>
                <Select label="Neighborhood" value={newArea} onChange={(e) => setNewArea(e.target.value)}>
                  <option value="Ameerpet">Ameerpet</option>
                  <option value="SR Nagar">SR Nagar</option>
                  <option value="Punjagutta">Punjagutta</option>
                </Select>
                <Input label="Label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Home / Office" required />
                <Input label="Contact phone" type="tel" autoComplete="tel" value={addressPhone} onChange={(e) => setAddressPhone(e.target.value)} required />
                <Input label="Address Line" value={newLine} onChange={(e) => setNewLine(e.target.value)} placeholder="Flat, Street, Landmark" required />
                <Button type="submit" size="sm" loading={busy} className="w-full">
                  Save Address
                </Button>
              </form>
            )}

            <Button
              variant="danger"
              size="md"
              className="w-full"
              leftIcon={<LogOut className="h-4 w-4" />}
              onClick={() => void onLogout()}
            >
              Log Out
            </Button>
          </div>

        <div className="rounded-xl border border-zp-border bg-white p-3 space-y-1 text-xs">
          <button
            type="button"
            onClick={() => { onSelectSection('about'); onClose(); }}
            className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-zp-text hover:bg-zp-bg"
          >
            <Info className="h-4 w-4 text-zp-primary" /> About ZIPPIT Marketplace
          </button>
          <button
            type="button"
            onClick={() => { onSelectSection('terms'); onClose(); }}
            className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-zp-text hover:bg-zp-bg"
          >
            <FileText className="h-4 w-4 text-zp-primary" /> Terms, Privacy & Policies
          </button>
          <div className="flex items-center gap-2 px-2 py-1.5 text-zp-text-secondary">
            <Shield className="h-3.5 w-3.5 text-zp-success-text" />
            <span>Account and privacy</span>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
