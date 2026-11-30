import type { HTMLAttributes, ReactNode } from "react";

interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  variant?: "base" | "elevated" | "modal";
  specular?: boolean;
  padding?: "none" | "sm" | "md" | "lg";
}

const paddingMap = {
  none: "",
  sm: "p-3",
  md: "p-4",
  lg: "p-6",
};

const variantMap = {
  base: "glass-surface",
  elevated: "glass-surface-elevated",
  modal: "glass-surface-modal",
};

export function GlassPanel({
  children,
  variant = "base",
  specular = true,
  padding = "md",
  className = "",
  ...rest
}: GlassPanelProps) {
  return (
    <div
      className={`rounded-[var(--radius-md)] ${variantMap[variant]} ${
        specular ? "glass-edge-top" : ""
      } ${paddingMap[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
