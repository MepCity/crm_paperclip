"use client";

import { formatDate } from "@crm/core/format";
import type { AbmSegmentPage, AbmShare } from "@crm/core/records/abm";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { monthName } from "@/lib/fiscal-labels";
import { useFormat } from "@/lib/format-context";
import { colorAt, GOOD } from "@/modules/analytics/chart-parts";
import { panel, useFigures } from "./parts";

/** Accounts per day as a line; the sentence below says where it began and ended. */
export function AccountsTrend({ days }: { days: AbmSegmentPage["trend"]["accounts"] }) {
  const t = useUiTranslations();
  const format = useFormat();
  const { number } = useFigures();
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return null;
  const top = Math.max(1, ...days.map(({ count }) => count));
  const width = 600;
  const height = 120;
  const at = (index: number) => (days.length > 1 ? (index / (days.length - 1)) * width : width);
  const points = days.map(
    ({ count }, index) => `${at(index)},${height - (count / top) * (height - 8) - 4}`,
  );
  // One day alone is drawn as a level.
  if (points.length === 1) points.unshift(`0,${points[0]?.split(",")[1]}`);
  const sentence = t(days.length > 1 ? "abm.accountsTrendHint" : "abm.accountsTrendStart", {
    first: number(first.count),
    from: formatDate(first.day, format),
    last: number(last.count),
    to: formatDate(last.day, format),
  });
  return (
    <section aria-label={t("abm.accountsTrend")} className={panel}>
      <h3 className="text-lg font-semibold">{t("abm.accountsTrend")}</h3>
      <svg
        role="img"
        aria-label={sentence}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-32 w-full"
      >
        <polyline
          points={points.join(" ")}
          fill="none"
          stroke={colorAt(0)}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <p className="text-sm text-text-muted">{sentence}</p>
    </section>
  );
}

export function DealTrend({ months }: { months: AbmSegmentPage["trend"]["deals"] }) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const { number, money } = useFigures();
  if (!months) return null;
  const top = Math.max(1, ...months.map(({ won }) => won));
  return (
    <section aria-label={t("abm.dealTrend")} className={panel}>
      <h3 className="text-lg font-semibold">{t("abm.dealTrend")}</h3>
      <p className="text-sm text-text-muted">{t("abm.dealTrendHint")}</p>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-text-muted">
            <th className="py-1 pr-4 font-semibold">{t("abm.month")}</th>
            <th className="w-1/2 py-1 pr-4 font-semibold">{t("abm.won")}</th>
            <th className="py-1 pr-4 font-semibold">{t("abm.lost")}</th>
            <th className="py-1 font-semibold">{t("abm.revenue")}</th>
          </tr>
        </thead>
        <tbody>
          {months.map(({ month, won, lost, revenue }) => (
            <tr key={month}>
              <td className="py-1 pr-4 whitespace-nowrap">
                {monthName(Number(month.slice(5)), language, Number(month.slice(0, 4)))}
              </td>
              <td className="py-1 pr-4">
                <Bar share={won / top} text={number(won)} color={GOOD} />
              </td>
              <td className="py-1 pr-4">{number(lost)}</td>
              <td className="py-1 whitespace-nowrap">{money(revenue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Bar({ share, text, color }: { share: number; text: string; color: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className="block h-3 grow rounded-sm bg-surface-hover" aria-hidden="true">
        <span
          className="block h-3 rounded-sm"
          style={{ width: `${share * 100}%`, backgroundColor: color }}
        />
      </span>
      <span className="w-16 text-right">{text}</span>
    </span>
  );
}

/** How many accounts share each value, as bars; nothing when the reader may not see the field. */
export function Shares({ title, shares }: { title: string; shares: readonly AbmShare[] | null }) {
  const t = useUiTranslations();
  const { number } = useFigures();
  if (!shares) return null;
  const top = Math.max(1, ...shares.map(({ count }) => count));
  return (
    <section aria-label={title} className={panel}>
      <h3 className="text-lg font-semibold">{title}</h3>
      {shares.length === 0 ? (
        <p className="text-text-muted">{t("abm.nothingHere")}</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {shares.map(({ id, name, count }) => (
            <li key={id} className="grid grid-cols-[12rem_1fr] items-center gap-3">
              <span className={`truncate ${name ? "" : "text-text-muted"}`} title={name ?? ""}>
                {name ?? t("abm.noLabel")}
              </span>
              <Bar
                share={count / top}
                text={number(count)}
                color={id ? colorAt(0) : "var(--color-chart-rest)"}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
