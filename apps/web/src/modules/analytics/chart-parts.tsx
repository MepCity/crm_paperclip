"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { type ReactNode, useMemo } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { createComponentPresenter, shortNumber } from "./labels";
import type { ComponentResult, MeasureInfo, RecordsRequest } from "./port";

const COLORS = [
  "#1f6be8",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#64748b",
] as const;
export const GOOD = "#059669";
export const BAD = "#dc2626";
export const colorAt = (index: number): string => COLORS[index % COLORS.length] as string;

export type RecordsLink = (
  request: Omit<RecordsRequest, "component" | "period" | "filter">,
) => string;

/** A chart element that opens its records; plain while the component is only a draft. */
export function Element({
  href,
  label,
  className,
  style,
  children,
}: {
  href: string | null;
  label: string;
  className?: string;
  style?: React.CSSProperties;
  children?: ReactNode;
}) {
  return href ? (
    <Link
      href={href}
      variant="body"
      aria-label={label}
      className={className ?? ""}
      {...(style ? { style } : {})}
    >
      {children}
    </Link>
  ) : (
    <span role="img" aria-label={label} className={className} style={style}>
      {children}
    </span>
  );
}

export function EmptyComponent() {
  const t = useUiTranslations();
  return (
    <div
      data-testid="empty-illustration"
      className="flex h-full flex-col items-center justify-center p-3 text-center"
    >
      <svg
        className="mb-2 size-12 text-border"
        viewBox="0 0 48 48"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="6" y="8" width="36" height="32" rx="4" />
        <path d="M12 32l8-10 6 6 10-12" />
      </svg>
      <span className="text-xs text-text-muted">{t("modules.analytics.noDataAvailable")}</span>
    </div>
  );
}

/** Numbers and names of one result; `brief` shortens where the component asks for it. */
export function useComponentPresenter(result: ComponentResult, component?: DashboardComponent) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const short = component?.short;
  return useMemo(() => {
    const context = {
      module: "module" in result ? result.module : "",
      ownerNames: result.state === "unavailable" ? {} : result.ownerNames,
      currency: result.state === "unavailable" ? null : result.currency,
      relations: (result.state === "ready" && result.relations) || [],
    };
    const presenter = createComponentPresenter(context, t, display, format);
    const briefly = (slot: number, value: number | null) =>
      value !== null && short?.measures.includes(slot) ? shortNumber(value, short, format) : null;
    return {
      ...presenter,
      /** Null: this number is written out. */
      briefly,
      brief: (slot: number, measure: MeasureInfo, value: number | null) =>
        briefly(slot, value) ?? presenter.amount(measure, value),
    };
  }, [result, short, t, display, format]);
}
