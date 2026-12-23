"use client";

import { formatCurrency, formatDate, formatNumber } from "@crm/core/format";
import type { NodeKind } from "@crm/core/motivator";
import type { GameState, Measure, Span, TargetState } from "@crm/core/motivator/model";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { Result } from "@/modules/functions/result";

export function useMotivatorText(currency: string) {
  const t = useUiTranslations();
  const format = useFormat();
  return {
    t,
    points: (value: number, measure: Measure) =>
      measure === "money"
        ? formatCurrency(value, currency, format)
        : formatNumber(value, { ...format, maximumFractionDigits: 2 }),
    span: ({ from, to }: Span) =>
      from === to
        ? formatDate(from, format)
        : t("motivator.range", { from: formatDate(from, format), to: formatDate(to, format) }),
    day: (value: string) => formatDate(value, format),
    holder: (kind: NodeKind, name: string) =>
      kind === "company" ? t("motivator.company") : name || t("motivator.unknown"),
  };
}

/** A number the viewer may not see. */
export function Hidden() {
  const t = useUiTranslations();
  return (
    <span className="text-text-muted" title={t("motivator.hiddenHelp")}>
      {t("motivator.hidden")}
    </span>
  );
}

const VARIANTS = {
  achieved: "success",
  on_track: "success",
  running: "success",
  off_track: "warning",
  missed: "danger",
  upcoming: "neutral",
  completed: "neutral",
} as const;
export function StateBadge({ state }: { state: GameState | TargetState }) {
  const t = useUiTranslations();
  return (
    <Badge variant={VARIANTS[state]} className="whitespace-nowrap">
      {t(`motivator.states.${state}`)}
    </Badge>
  );
}

/** Reads the page again every minute while it is on screen. */
export function useLiveNumbers(): void {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [router]);
}

const CODES = [
  "required",
  "limit",
  "positive",
  "taken",
  "invalid",
  "two",
  "rounds",
  "seconds",
  "two_teams",
  "twice",
  "lead_member",
  "past",
  "before_start",
  "overlap",
  "current_user",
] as const;

/** What the server refused; `places` names the parts of the form. */
export function Problem({
  result,
  places = {},
}: {
  result: Result<unknown> | null;
  places?: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  const lines = Object.entries(result.fields).flatMap(([path, codes]) =>
    path === "limit"
      ? [t("motivator.problem.room")]
      : [...new Set(codes)].map((code) => {
          const text = t(`motivator.problem.${CODES.find((one) => one === code) ?? "invalid"}`);
          return places[path] ? `${places[path]}: ${text}` : text;
        }),
  );
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length
        ? lines.map((line) => <p key={line}>{line}</p>)
        : (result.message ?? t("common.error"))}
    </div>
  );
}
