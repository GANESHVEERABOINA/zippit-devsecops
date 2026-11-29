import { AlertTriangle, CheckCircle2, Clock, ShieldCheck, XCircle, Circle } from 'lucide-react';
import { getStatusMeta, type SemanticTone } from '../../lib/format';

export interface StatusBadgeProps {
  status: string | null | undefined;
  label?: string;
  tone?: SemanticTone;
  showIcon?: boolean;
  className?: string;
}

const TONE_CLASSES: Record<SemanticTone, string> = {
  success: 'bg-zp-success-bg text-zp-success-text',
  warning: 'bg-zp-warning-bg text-zp-warning-text',
  in_progress: 'bg-zp-tint text-zp-primary-deep',
  error: 'bg-zp-error-bg text-zp-error-text',
  neutral: 'bg-zp-neutral text-zp-text-secondary',
  approved: 'bg-zp-approved-bg text-zp-approved-text',
};

function ToneIcon({ tone }: { tone: SemanticTone }) {
  switch (tone) {
    case 'success':
      return <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'in_progress':
      return <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'error':
      return <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case 'approved':
      return <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />;
    default:
      return <Circle className="h-2.5 w-2.5 shrink-0 fill-current" aria-hidden="true" />;
  }
}

export function StatusBadge({ status, label, tone, showIcon = true, className = '' }: StatusBadgeProps) {
  const meta = getStatusMeta(status);
  const resolvedTone = tone ?? meta.tone;
  const resolvedLabel = label ?? meta.label;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold leading-tight whitespace-nowrap ${TONE_CLASSES[resolvedTone]} ${className}`}
    >
      {showIcon && <ToneIcon tone={resolvedTone} />}
      <span>{resolvedLabel}</span>
    </span>
  );
}
