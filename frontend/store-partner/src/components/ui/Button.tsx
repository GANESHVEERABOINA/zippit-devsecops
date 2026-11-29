import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost' | 'success';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-zp-primary text-white hover:bg-zp-primary-hover border border-transparent shadow-xs',
  secondary: 'bg-zp-tint text-zp-primary-deep hover:bg-zp-brand-border border border-transparent',
  outline: 'bg-white text-zp-text border border-zp-border hover:bg-zp-bg hover:border-zp-border-strong',
  danger: 'bg-zp-error-bg text-zp-error-text border border-zp-error-border hover:bg-zp-error-border',
  ghost: 'bg-transparent text-zp-text-secondary hover:bg-zp-neutral hover:text-zp-text border border-transparent',
  success: 'bg-zp-success-bg text-zp-success-text border border-zp-success-border hover:bg-zp-success-border',
};

const SIZE_CLASSES: Record<NonNullable<ButtonProps['size']>, string> = {
  xs: 'h-7 px-2.5 text-xs rounded-md gap-1',
  sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
  md: 'h-10 px-4 text-sm rounded-lg gap-2',
  lg: 'h-11 px-5 text-sm rounded-xl gap-2',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  leftIcon,
  rightIcon,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-zp-primary focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: 'default' | 'subtle' | 'danger' | 'inverse';
  size?: 'sm' | 'md' | 'lg';
}

const ICON_VARIANT: Record<NonNullable<IconButtonProps['variant']>, string> = {
  default: 'bg-white border border-zp-border text-zp-text-secondary hover:bg-zp-bg hover:text-zp-text',
  subtle: 'bg-transparent text-zp-text-secondary hover:bg-zp-neutral hover:text-zp-text',
  danger: 'bg-transparent text-zp-error-text hover:bg-zp-error-bg',
  inverse: 'bg-white/15 text-white hover:bg-white/25 border border-white/20',
};

const ICON_SIZE: Record<NonNullable<IconButtonProps['size']>, string> = {
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-9 w-9 rounded-lg',
  lg: 'h-10 w-10 rounded-xl',
};

export function IconButton({
  label,
  variant = 'default',
  size = 'md',
  className = '',
  children,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${ICON_VARIANT[variant]} ${ICON_SIZE[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
