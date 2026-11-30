import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className = "" }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center px-6 py-10 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-glass)] bg-[var(--surface-glass-1)] ${className}`}
    >
      <div className="w-11 h-11 rounded-[var(--radius-md)] bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)] flex items-center justify-center mb-3 border border-[var(--accent-indigo)]/25">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="text-xs text-[var(--text-muted)] max-w-md mt-1 leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-4 flex items-center gap-2">{action}</div>}
    </div>
  );
}
