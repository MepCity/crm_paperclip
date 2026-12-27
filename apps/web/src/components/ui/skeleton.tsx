"use client";

import "@/components/parts.css";

import { useUiTranslations } from "@/i18n/client-provider";

const skeletonStyles = {
  row: "h-4 w-full",
  block: "h-24 w-full",
} as const;

export function Skeleton({
  variant = "block",
  animate = true,
}: {
  variant?: keyof typeof skeletonStyles;
  animate?: boolean;
}) {
  const t = useUiTranslations();
  return (
    <div>
      <span role="status" className="sr-only">
        {t("common.loading")}
      </span>
      <div
        aria-hidden="true"
        className={`${animate ? "crm-skeleton " : ""}relative overflow-hidden rounded-md bg-surface-hover ${skeletonStyles[variant]}`}
      />
    </div>
  );
}
