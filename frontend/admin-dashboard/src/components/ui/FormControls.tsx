import { forwardRef, useId, useState, type InputHTMLAttributes, type SelectHTMLAttributes } from 'react';
import { ChevronDown, Eye, EyeOff, Search, X } from 'lucide-react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string | null;
  containerClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, id, type = 'text', containerClassName = '', className = '', ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errorId = `${inputId}-err`;
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === 'password';
  const resolvedType = isPassword ? (revealed ? 'text' : 'password') : type;

  return (
    <div className={`space-y-1.5 ${containerClassName}`}>
      {label && (
        <label htmlFor={inputId} className="block text-xs font-semibold text-zp-text">
          {label}
        </label>
      )}
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          type={resolvedType}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-zp-text placeholder-zp-placeholder transition-colors focus:border-zp-primary focus:outline-none disabled:bg-zp-neutral disabled:text-zp-text-secondary ${
            isPassword ? 'pr-10' : ''
          } ${error ? 'border-zp-error-text' : 'border-zp-border'} ${className}`}
          {...rest}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? 'Hide password' : 'Show password'}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-zp-text-secondary hover:bg-zp-neutral hover:text-zp-text"
          >
            {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {hint && !error && <p className="text-[11px] text-zp-text-secondary">{hint}</p>}
      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-zp-error-text">
          {error}
        </p>
      )}
    </div>
  );
});

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  onClear?: () => void;
  shortcutHint?: string;
}

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  { value, onClear, shortcutHint, className = '', ...rest },
  ref,
) {
  const hasValue = typeof value === 'string' ? value.length > 0 : Boolean(value);
  return (
    <div className="relative w-full">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zp-text-secondary" aria-hidden="true" />
      <input
        ref={ref}
        type="search"
        value={value}
        className={`w-full rounded-lg border border-zp-border bg-white py-2 pl-9 pr-14 text-sm text-zp-text placeholder-zp-placeholder transition-colors focus:border-zp-primary focus:outline-none ${className}`}
        {...rest}
      />
      <div className="absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
        {hasValue && onClear ? (
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear search"
            className="rounded p-1 text-zp-text-secondary hover:bg-zp-neutral hover:text-zp-text"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : shortcutHint ? (
          <kbd className="hidden rounded border border-zp-border bg-zp-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zp-text-secondary sm:inline-block">
            {shortcutHint}
          </kbd>
        ) : null}
      </div>
    </div>
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  containerClassName?: string;
}

export function Select({ label, id, containerClassName = '', className = '', children, ...rest }: SelectProps) {
  const autoId = useId();
  const selectId = id ?? autoId;
  return (
    <div className={`space-y-1.5 ${containerClassName}`}>
      {label && (
        <label htmlFor={selectId} className="block text-xs font-semibold text-zp-text">
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={selectId}
          className={`w-full appearance-none rounded-lg border border-zp-border bg-white py-2 pl-3 pr-8 text-sm text-zp-text focus:border-zp-primary focus:outline-none disabled:bg-zp-neutral disabled:text-zp-text-secondary ${className}`}
          {...rest}
        >
          {children}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zp-text-secondary" aria-hidden="true" />
      </div>
    </div>
  );
}

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  loading?: boolean;
}

export function ToggleSwitch({ checked, onChange, label, description, disabled = false, loading = false }: ToggleSwitchProps) {
  const id = useId();
  const isDisabled = disabled || loading;
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-semibold text-zp-text cursor-pointer">
          {label}
        </label>
        {description && <p className="text-xs text-zp-text-secondary">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-busy={loading || undefined}
        disabled={isDisabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          checked ? 'bg-zp-primary' : 'bg-zp-border-strong'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}
