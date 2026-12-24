import type { ReactNode } from "react";

const badgeStyles = {
  neutral: "bg-surface-hover text-text",
  // The success token itself reaches 4.25:1 on its tint above the page surface.
  success: "bg-success/10 text-success-hover",
  warning: "bg-warning/10 text-warning",
  danger: "bg-danger/10 text-danger",
} as const;

const badgeBase = "inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold";

export function Badge({
  children,
  variant = "neutral",
  className = "",
  ...props
}: {
  children: ReactNode;
  variant?: keyof typeof badgeStyles;
} & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={`${badgeBase} ${badgeStyles[variant]} ${className}`.trim()} {...props}>
      {children}
    </span>
  );
}
