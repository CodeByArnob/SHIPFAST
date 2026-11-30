import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "success";
type ButtonSize = "xs" | "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--accent-indigo)] text-[var(--text-on-accent)] hover:brightness-110 border border-white/15 shadow-[0_4px_18px_rgba(99,102,241,0.35)]",
  secondary:
    "bg-[var(--surface-glass-2)] text-[var(--text-primary)] hover:bg-[var(--surface-glass-3)] border border-[var(--border-glass)]",
  ghost:
    "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent",
  danger:
    "bg-[var(--status-danger-soft)] text-[var(--status-danger)] hover:brightness-110 border border-[var(--status-danger)]/35",
  success:
    "bg-[var(--status-success-soft)] text-[var(--status-success)] hover:brightness-110 border border-[var(--status-success)]/35",
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: "h-7 px-2.5 text-xs gap-1.5 rounded-[var(--radius-xs)]",
  sm: "h-8 px-3 text-xs gap-1.5 rounded-[var(--radius-sm)]",
  md: "h-9 px-4 text-sm gap-2 rounded-[var(--radius-sm)]",
  lg: "h-10 px-5 text-sm gap-2 rounded-[var(--radius-md)]",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  children,
  disabled,
  className = "",
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center whitespace-nowrap shrink-0 font-medium transition-all duration-150 cursor-pointer select-none focus-ring disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.985] ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : icon}
      {children}
    </button>
  );
}
