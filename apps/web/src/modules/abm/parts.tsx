"use client";

import { formatCurrency, formatNumber, formatPercent } from "@crm/core/format";
import {
  type AbmFigures,
  type AbmInput,
  type AbmSegmentInput,
  TECHNIQUES,
  techniqueLabels,
  wonRate,
} from "@crm/core/records/abm";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { homeCurrencyCode } from "@/lib/records/record-format";

export const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";

const REFRESH_MS = 2000;
/** Brings the progress of a calculation to the page until it is done. */
export function useProgress(calculating: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!calculating) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [calculating, router]);
}

/** Texts of the results; a number the reader may not see says so. */
export function useFigures() {
  const t = useUiTranslations();
  const format = useFormat();
  const shown = (value: number | null, text: (value: number) => string): ReactNode =>
    value === null ? (
      <span role="img" aria-label={t("abm.notVisible")} title={t("abm.notVisible")}>
        —
      </span>
    ) : (
      text(value)
    );
  const number = (value: number) => formatNumber(value, format);
  const money = (value: number | null) =>
    shown(value, (amount) => formatCurrency(amount, homeCurrencyCode(format), format));
  return {
    number,
    money,
    rate: (figures: AbmFigures) => {
      const rate = wonRate(figures);
      if (figures.won === null) return shown(null, String);
      return rate === null ? "–" : formatPercent(rate / 100, format);
    },
  };
}

/** The four results of a group of accounts. */
export function FigureTiles({ figures }: { figures: AbmFigures }) {
  const t = useUiTranslations();
  const { number, money, rate } = useFigures();
  const tiles: [string, ReactNode, string?][] = [
    [t("abm.accounts"), number(figures.accounts)],
    [t("abm.revenue"), money(figures.revenue)],
    [
      t("abm.pipeline"),
      money(figures.pipeline),
      figures.open === null ? undefined : t("abm.openDeals", { count: number(figures.open) }),
    ],
    [
      t("abm.wonRate"),
      rate(figures),
      figures.won === null || figures.lost === null
        ? undefined
        : t("abm.wonOf", { won: number(figures.won), lost: number(figures.lost) }),
    ],
  ];
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map(([name, value, detail]) => (
        <div key={name} className="rounded-lg border border-border bg-surface p-4">
          <dt className="text-sm text-text-muted">{name}</dt>
          <dd className="text-xl font-semibold text-text">{value}</dd>
          {detail && <dd className="text-sm text-text-muted">{detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** What a segment asks for, technique by technique. */
export function SegmentLabels({
  settings,
  labels,
}: {
  settings: AbmInput;
  labels: AbmSegmentInput["labels"];
}) {
  const t = useUiTranslations();
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {TECHNIQUES.map((technique) => {
        const names = techniqueLabels(settings, technique).filter(({ id }) =>
          labels[technique].includes(id),
        );
        return (
          names.length > 0 && (
            <span key={technique} className="inline-flex flex-wrap items-center gap-1 text-sm">
              <span className="text-text-muted">{t(`abm.technique.${technique}`)}:</span>
              {names.map(({ id, name }) => (
                <Badge key={id}>{name}</Badge>
              ))}
            </span>
          )
        );
      })}
    </div>
  );
}
