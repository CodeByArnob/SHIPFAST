import type { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

const fieldBase =
  "bg-[var(--surface-input)] border border-[var(--border-input,var(--border-glass))] rounded-[var(--radius-sm)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] shadow-[inset_0_1px_2px_rgba(15,23,42,0.03)] focus-ring focus:border-[var(--border-focus)] transition-colors";

function withWidth(className: string): string {
  return /(?:^|\s)(?:[a-z]+:)*w-/.test(className) ? className : `w-full ${className}`;
}

export function Input({
  className = "",
  mono = false,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return (
    <input
      className={`${fieldBase} ${mono ? "font-mono text-xs" : ""} ${withWidth(className)}`}
      {...rest}
    />
  );
}

export function Textarea({
  className = "",
  mono = false,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }) {
  return (
    <textarea
      className={`${fieldBase} resize-y ${mono ? "font-mono text-xs" : ""} ${withWidth(className)}`}
      {...rest}
    />
  );
}

export function Select({ className = "", ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${fieldBase} ${withWidth(className)}`} {...rest} />;
}
