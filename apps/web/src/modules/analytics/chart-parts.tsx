"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { type ReactNode, useMemo } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { createComponentPresenter, shortNumber } from "./labels";
import type { ComponentResult, MeasureInfo, RecordsRequest } from "./port";
import "@/components/parts.css";

const COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
  "var(--color-chart-6)",
  "var(--color-chart-7)",
] as const;
export const GOOD = "var(--color-chart-good)";
export const BAD = "var(--color-chart-bad)";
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

export function CardLoadingBars() {
  const t = useUiTranslations();
  return (
    <div
      role="status"
      data-testid="card-loading-bars"
      className="flex h-full flex-1 items-center justify-center"
    >
      <span className="crm-card-loader" aria-hidden="true">
        <span className="crm-card-loader-bar" />
        <span className="crm-card-loader-bar" />
        <span className="crm-card-loader-bar" />
      </span>
      <span className="sr-only">{t("dashboards.card.loading")}</span>
    </div>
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
        className="size-12 text-text-empty"
        viewBox="0 0 48 48"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M8 26 13 12h22l5 14v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V26Z" />
        <path d="M8 26h9l3 4h8l3-4h9" />
      </svg>
      <span className="sr-only">{t("modules.analytics.noDataAvailable")}</span>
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
