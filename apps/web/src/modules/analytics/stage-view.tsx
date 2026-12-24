"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import {
  BAD,
  colorAt,
  Element,
  GOOD,
  type RecordsLink,
  useComponentPresenter,
} from "./chart-parts";
import type { StageResult } from "./port";
import { STAGE_KINDS, type StageKind, type StageRow } from "./stages";

const KIND_COLORS: Record<StageKind, string> = {
  moved: GOOD,
  delayed: "var(--color-chart-delayed)",
  waiting: colorAt(0),
  stalled: BAD,
};
/** Height of one step of the stairs. */
const STEP = 10;

/** How records went through the values of a picklist. */
export function StageView({
  component,
  result,
  link,
}: {
  component: DashboardComponent;
  result: StageResult;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result, component);
  const { summary, field } = result;
  const style = component.style ?? "basic";
  const grouping = { field, unit: null };
  const nameOf = (row: StageRow) => presenter.group(grouping, { key: row.stage, value: row.stage });
  const percent = (part: number, whole: number) =>
    formatNumber(whole ? Math.round((part / whole) * 1000) / 10 : 0, format);

  /** One number of a stage; it opens the stays it counts. */
  const count = (row: StageRow, value: number, part?: StageKind | "won" | "lost") => (
    <Element
      href={
        (value > 0 && link?.({ group: row.stage, ...(part ? { breakdown: part } : {}) })) || null
      }
      label={t("dashboards.element", {
        name: t("dashboards.cell", {
          row: nameOf(row),
          column: t(`dashboards.stages.${part ?? "total"}`),
        }),
        value: formatNumber(value, format),
      })}
    >
      {presenter.briefly(0, value) ?? formatNumber(value, format)}
    </Element>
  );
  const legend = (
    <ul className="flex flex-wrap gap-x-3 pb-1" aria-hidden>
      {STAGE_KINDS.map((kind) => (
        <li key={kind} className="flex items-center gap-1">
          <span
            className="inline-block size-2.5 rounded-full"
            style={{ backgroundColor: KIND_COLORS[kind] }}
          />
          {t(`dashboards.stages.${kind}`)}
        </li>
      ))}
    </ul>
  );
  /** The four kinds as parts of one bar. */
  const parts = (row: StageRow, whole: number) =>
    STAGE_KINDS.filter((kind) => row.counts[kind] > 0).map((kind) => (
      <Element
        key={kind}
        href={link?.({ group: row.stage, breakdown: kind }) ?? null}
        label={t("dashboards.element", {
          name: t("dashboards.cell", {
            row: nameOf(row),
            column: t(`dashboards.stages.${kind}`),
          }),
          value: formatNumber(row.counts[kind], format),
        })}
        className="block h-full overflow-hidden text-center text-primary-text"
        style={{
          width: `${(row.counts[kind] / whole) * 100}%`,
          minWidth: 2,
          backgroundColor: KIND_COLORS[kind],
        }}
      >
        {row.counts[kind] / whole > 0.08 && (
          <span aria-hidden>{formatNumber(row.counts[kind], format)}</span>
        )}
      </Element>
    ));

  const drawing = () => {
    if (style === "table")
      return (
        <table className="w-full">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th scope="col" className="py-1.5 text-left">
                {t("dashboards.stages.stage")}
              </th>
              {(["total", ...STAGE_KINDS, "won", "lost"] as const).map((name) => (
                <th key={name} scope="col" className="px-2 py-1.5 text-right">
                  {t(`dashboards.stages.${name}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.rows.map((row) => (
              <tr key={row.stage} className="border-b border-border/40">
                <th scope="row" className="py-1.5 text-left font-normal">
                  {nameOf(row)}
                </th>
                <td className="px-2 text-right font-semibold">{count(row, row.total)}</td>
                {STAGE_KINDS.map((kind) => (
                  <td key={kind} className="px-2 text-right">
                    {count(row, row.counts[kind], kind)}
                  </td>
                ))}
                <td className="px-2 text-right">{count(row, row.won, "won")}</td>
                <td className="px-2 text-right">{count(row, row.lost, "lost")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    if (style === "stacked") {
      const highest = Math.max(1, ...summary.rows.map((row) => row.total));
      return (
        <>
          {legend}
          <ul className="space-y-1.5">
            {summary.rows.map((row) => (
              <li key={row.stage} className="flex items-center gap-2">
                <span className="w-1/4 shrink-0 truncate" title={nameOf(row)}>
                  {nameOf(row)}
                </span>
                <span className="flex h-5 min-w-0 flex-1">{parts(row, highest)}</span>
                <span className="w-12 shrink-0 text-right font-semibold">
                  {count(row, row.total)}
                </span>
              </li>
            ))}
          </ul>
        </>
      );
    }
    return (
      <>
        {style === "advanced" && legend}
        <ol className="flex gap-1">
          {summary.rows.map((row, index) => (
            <li
              key={row.stage}
              className="min-w-24 flex-1 rounded-t border-t-4 border-primary bg-primary-subtle p-2"
              style={{ marginTop: index * STEP }}
            >
              <span className="block truncate" title={nameOf(row)}>
                {nameOf(row)}
              </span>
              <span className="block text-lg font-semibold text-text">{count(row, row.total)}</span>
              <span className="block text-text-muted">
                {t("dashboards.stages.forward")}:{" "}
                {t("dashboards.stages.share", {
                  value: formatNumber(row.forward, format),
                  percent: percent(row.forward, row.total),
                })}
              </span>
              {style === "advanced" && (
                <>
                  <span className="my-1 flex h-4">{row.total > 0 && parts(row, row.total)}</span>
                  <span className="block">
                    {t("dashboards.stages.won")}: {count(row, row.won, "won")} ·{" "}
                    {t("dashboards.stages.lost")}: {count(row, row.lost, "lost")}
                  </span>
                </>
              )}
            </li>
          ))}
        </ol>
      </>
    );
  };
  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <div className="min-h-0 flex-1 overflow-auto">{drawing()}</div>
      <p className="flex flex-wrap gap-x-4 pt-1 text-text-muted">
        <span>
          {t("dashboards.stages.winRate", {
            percent: percent(summary.won, summary.records),
            won: formatNumber(summary.won, format),
            total: formatNumber(summary.records, format),
          })}
        </span>
        {summary.outside > 0 && (
          <Element
            href={link?.({ breakdown: "outside" }) ?? null}
            label={t("dashboards.stages.outside", { count: summary.outside })}
          >
            {t("dashboards.stages.outside", { count: summary.outside })}
          </Element>
        )}
      </p>
    </div>
  );
}
