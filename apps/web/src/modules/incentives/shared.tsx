"use client";

import { formatCurrency, formatDate, formatNumber } from "@crm/core/format";
import type { CommissionLine } from "@crm/core/incentives";
import type {
  CommissionState,
  EntryState,
  PaymentState,
  PlanState,
} from "@crm/core/incentives/model";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { Result } from "@/modules/functions/result";

export function useIncentiveText(currency: string) {
  const t = useUiTranslations();
  const format = useFormat();
  const day = (value: string) => formatDate(value, format);
  const range = ({ from, to }: { from: string; to: string }) =>
    t("incentives.range", { from: day(from), to: day(to) });
  return {
    t,
    format,
    day,
    range,
    money: (value: number) => formatCurrency(value, currency, format),
    number: (value: number) => formatNumber(value, { ...format, maximumFractionDigits: 6 }),
    person: (name: string) => name || t("incentives.unknown"),
    /** What an incentive is for: a sale or a period of a quota. */
    source: (line: Pick<CommissionLine, "record" | "period" | "eventDay">) =>
      line.period
        ? range(line.period)
        : line.record
          ? (line.record.name ?? t("incentives.record"))
          : day(line.eventDay),
  };
}

const VARIANTS = {
  collecting: "neutral",
  pending: "warning",
  approved: "success",
  rejected: "danger",
  offset: "neutral",
} as const;
export function StateBadge({ state }: { state: CommissionState }) {
  const t = useUiTranslations();
  return (
    <Badge variant={VARIANTS[state]} className="whitespace-nowrap">
      {t(`incentives.states.${state}`)}
    </Badge>
  );
}
export function EntryBadge({ state }: { state: EntryState }) {
  const t = useUiTranslations();
  return (
    <Badge variant={VARIANTS[state]} className="whitespace-nowrap">
      {t(`incentives.entryStates.${state}`)}
    </Badge>
  );
}
export function PaymentBadge({ state }: { state: PaymentState }) {
  const t = useUiTranslations();
  return (
    <Badge variant={state === "paid" ? "success" : "warning"} className="whitespace-nowrap">
      {t(`incentives.paymentStates.${state}`)}
    </Badge>
  );
}
export function PlanBadge({ state }: { state: PlanState }) {
  const t = useUiTranslations();
  return (
    <Badge variant={state === "active" ? "success" : "neutral"} className="whitespace-nowrap">
      {t(`incentives.planStates.${state}`)}
    </Badge>
  );
}

/** A number the viewer may not see. */
export function Hidden() {
  const t = useUiTranslations();
  return (
    <span className="text-text-muted" title={t("incentives.hiddenHelp")}>
      {t("incentives.hidden")}
    </span>
  );
}

export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lg font-semibold text-text">{title}</h3>
      {children}
    </div>
  );
}

const PROBLEMS = [
  "required",
  "code",
  "taken",
  "limit",
  "module",
  "criteria",
  "recipient_field",
  "amount_field",
  "date_field",
  "items_field",
  "quota",
  "forecast_period",
  "one_set",
  "percent_quantity",
  "tiers",
  "tier_order",
  "last_tier_open",
  "last_tier_end",
  "products",
  "product_twice",
  "products_limit",
  "rest_twice",
  "recipients",
  "approvers",
  "order",
  "too_long",
  "past",
  "past_day",
  "own_incentive",
] as const;
export function useProblemText() {
  const t = useUiTranslations();
  return (code: string) =>
    t(`incentives.problems.${PROBLEMS.find((one) => one === code) ?? "invalid"}`);
}

/** What the server refused. */
export function Refusal({ result }: { result: Result<unknown> | null }) {
  const t = useUiTranslations();
  const text = useProblemText();
  if (!result || result.ok) return null;
  const lines = [...new Set(Object.values(result.fields).flat().map(text))];
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length
        ? lines.map((line) => <p key={line}>{line}</p>)
        : (result.message ?? t("common.error"))}
    </div>
  );
}
