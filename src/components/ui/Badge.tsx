import type { ReactNode } from "react";

type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-[var(--surface-glass-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]",
  accent: "bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)] border-[var(--accent-indigo)]/30",
  success: "bg-[var(--status-success-soft)] text-[var(--status-success)] border-[var(--status-success)]/30",
  warning: "bg-[var(--status-warning-soft)] text-[var(--status-warning)] border-[var(--status-warning)]/30",
  danger: "bg-[var(--status-danger-soft)] text-[var(--status-danger)] border-[var(--status-danger)]/30",
  info: "bg-[var(--status-info-soft)] text-[var(--status-info)] border-[var(--status-info)]/30",
};

const dotColors: Record<BadgeTone, string> = {
  neutral: "bg-[var(--text-muted)]",
  accent: "bg-[var(--accent-indigo)]",
  success: "bg-[var(--status-success)]",
  warning: "bg-[var(--status-warning)]",
  danger: "bg-[var(--status-danger)]",
  info: "bg-[var(--status-info)]",
};

export function Badge({ children, tone = "neutral", dot = false, className = "" }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium border rounded-[var(--radius-pill)] tabular-nums whitespace-nowrap ${toneClasses[tone]} ${className}`}
    >
      {dot && <span className={`w-1.5 h-1.5 rounded-full ${dotColors[tone]}`} />}
      {children}
    </span>
  );
}
