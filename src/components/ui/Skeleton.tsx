export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`glass-skeleton rounded-[var(--radius-xs)] ${className}`} aria-hidden="true" />;
}
