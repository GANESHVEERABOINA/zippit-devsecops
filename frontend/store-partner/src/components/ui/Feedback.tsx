import type { ReactNode } from 'react';
import { AlertCircle, Loader2, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { StreamConnectionState } from '../../lib/sse';
import { formatTime } from '../../lib/format';
import { Button } from './Button';

export function LoadingSpinner({ label = 'Loading...', size = 'md' }: { label?: string; size?: 'sm' | 'md' | 'lg' }) {
  const iconCls = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-7 w-7' : 'h-5 w-5';
  return (
    <div className="inline-flex items-center gap-2 text-xs font-medium text-zp-text-secondary" role="status" aria-live="polite">
      <Loader2 className={`${iconCls} animate-spin text-zp-primary`} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-zp-border/75 ${className}`} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-zp-border bg-white px-6 py-10 text-center">
      {icon && <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-zp-neutral text-zp-text-secondary">{icon}</div>}
      <p className="text-sm font-bold text-zp-text">{title}</p>
      {description && <p className="mt-1 max-w-sm text-xs text-zp-text-secondary">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zp-error-border bg-zp-error-bg/70 px-4 py-3 text-sm text-zp-error-text"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">{title}</p>
          <p className="text-xs opacity-90">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="outline" size="xs" leftIcon={<RefreshCw className="h-3 w-3" />} onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Tooltip({ content, children }: { content: string; children: ReactNode }) {
  return (
    <span className="group relative inline-flex items-center" title={content}>
      {children}
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute bottom-full left-1/2 z-40 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-zp-text px-2 py-1 text-[10px] font-medium text-white opacity-0 shadow-sm transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
      >
        {content}
      </span>
    </span>
  );
}

export function ConnectionIndicator({
  state,
  lastSyncedAt,
}: {
  state: StreamConnectionState;
  lastSyncedAt?: Date | null;
}) {
  const styles: Record<StreamConnectionState, { bg: string; dot: string; label: string; offline?: boolean }> = {
    connected: { bg: 'bg-zp-success-bg text-zp-success-text', dot: 'bg-zp-success-text', label: 'Live • Synced' },
    connecting: { bg: 'bg-zp-tint text-zp-primary-deep', dot: 'bg-zp-primary-deep', label: 'Connecting' },
    reconnecting: { bg: 'bg-zp-warning-bg text-zp-warning-text', dot: 'bg-zp-warning-text', label: 'Reconnecting' },
    offline: { bg: 'bg-zp-error-bg text-zp-error-text', dot: 'bg-zp-error-text', label: 'Offline', offline: true },
  };
  const cfg = styles[state];
  const lastText = lastSyncedAt ? `Last synced ${formatTime(lastSyncedAt)}` : 'Real-time updates';

  return (
    <Tooltip content={lastText}>
      <span
        aria-label={`${cfg.label} (${lastText})`}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${cfg.bg}`}
      >
        {cfg.offline ? (
          <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
        ) : (
          <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
        )}
        <span>{cfg.label}</span>
        {!cfg.offline && <Wifi className="sr-only" />}
      </span>
    </Tooltip>
  );
}
