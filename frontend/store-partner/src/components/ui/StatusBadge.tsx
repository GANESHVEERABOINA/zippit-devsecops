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
  success: 'bg-[#DCFCE7] text-[#166534]',
  warning: 'bg-[#FEF3C7] text-[#92400E]',
  in_progress: 'bg-[#E0E7FF] text-[#3730A3]',
  error: 'bg-[#FEE2E2] text-[#991B1B]',
  neutral: 'bg-[#F1F5F9] text-[#475569]',
  approved: 'bg-[#DBEAFE] text-[#1E40AF]',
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
