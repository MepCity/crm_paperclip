"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { colorAt, Element, type RecordsLink, useComponentPresenter } from "./chart-parts";
import { conversionRate } from "./conversion-rate";
import { componentTitle } from "./labels";
import type { ConversionResult } from "./port";

/** How many records of the first stage reached each later one, in the chosen style. */
export function ConversionView({
  component,
  result,
  link,
}: {
  component: DashboardComponent;
  result: ConversionResult;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result, component);
  const count = (value: number) => presenter.brief(0, { function: "count", field: null }, value);
  const percent = (reached: number | undefined, of: number | undefined) => {
    const rate = conversionRate(reached ?? 0, of ?? 0);
    return rate === null ? "—" : t("dashboards.percent", { value: formatNumber(rate, format) });
  };
  const names = result.stages.map((name) => componentTitle(name, t));
  const { totals } = result;
  const first = totals[0] ?? 0;
  const last = totals.at(-1) ?? 0;
  const rate = percent(last, first);
  const cell = (counts: readonly number[], index: number, group?: { key: string | null }) => {
    const value = counts[index] ?? 0;
    const name = names[index] ?? "";
    return (
      <Element
        href={
          value > 0
            ? (link?.({ row: index, ...(group ? { group: group.key } : {}) }) ?? null)
            : null
        }
        label={t("dashboards.element", {
          name: group
            ? t("dashboards.cell", { row: rowName(group as { key: string | null }), column: name })
            : name,
          value: formatNumber(value, format),
        })}
      >
        {count(value)}
      </Element>
    );
  };
  const { grouping } = result;
  const rowName = (group: { key: string | null }) => {
    const row = result.rows.find(({ key }) => key === group.key);
    return grouping && row ? presenter.group(grouping, row) : "";
  };
  const style = component.style ?? "standard";
  const steps = names.map((name, index) => ({
    // Two stages may have one name.
    key: `${index} ${name}`,
    name,
    index,
    total: totals[index] ?? 0,
  }));

  const table = (stepped: boolean) => (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b border-border text-text-muted">
          {grouping && (
            <th scope="col" className="py-1.5 text-left">
              {presenter.grouping(grouping)}
            </th>
          )}
          {steps.map(({ key, name, index }) => (
            <th key={key} scope="col" className="px-2 py-1.5 text-right">
              {stepped && index > 0 && <span aria-hidden>→ </span>}
              {name}
            </th>
          ))}
          <th scope="col" className="py-1.5 pl-2 text-right">
            {t("dashboards.conversion.rate")}
          </th>
        </tr>
      </thead>
      <tbody>
        {grouping &&
          result.rows.map((row) => (
            <tr key={row.key ?? "\u0000"} className="border-b border-border/40">
              <th scope="row" className="py-1.5 text-left font-normal">
                {rowName(row)}
              </th>
              {steps.map(({ key, index }) => (
                <td key={key} className="px-2 py-1.5 text-right">
                  {cell(row.counts, index, row)}
                  {index > 0 && (
                    <span className="ml-1 text-text-muted">
                      ({percent(row.counts[index], row.counts[index - 1])})
                    </span>
                  )}
                </td>
              ))}
              <td className="py-1.5 pl-2 text-right">
                {percent(row.counts.at(-1), row.counts[0])}
              </td>
            </tr>
          ))}
      </tbody>
      <tfoot>
        <tr className="font-semibold">
          {grouping && <td className="py-1.5">{t("dashboards.total")}</td>}
          {steps.map(({ key, index }) => (
            <td key={key} className="px-2 py-1.5 text-right">
              {cell(totals, index)}
              {index > 0 && (
                <span className="ml-1 font-normal text-text-muted">
                  ({percent(totals[index], totals[index - 1])})
                </span>
              )}
            </td>
          ))}
          <td className="py-1.5 pl-2 text-right">{rate}</td>
        </tr>
      </tfoot>
    </table>
  );
  const overall = (
    <p className="text-center text-sm">{t("dashboards.conversion.rateOf", { value: rate })}</p>
  );

  if (style === "segment") return <div className="h-full overflow-auto">{table(true)}</div>;
  if (style === "compact")
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 overflow-auto">
        <ol className="flex flex-wrap items-center justify-center gap-4">
          {steps.map(({ key, name, index }) => (
            <li key={key} className="flex items-center gap-4">
              {index > 0 && (
                <span className="text-xs text-text-muted">
                  {percent(totals[index], totals[index - 1])} <span aria-hidden>→</span>
                </span>
              )}
              <span className="flex flex-col items-center">
                <span className="text-2xl font-semibold">{cell(totals, index)}</span>
                <span className="text-xs text-text-muted">{name}</span>
              </span>
            </li>
          ))}
        </ol>
        {overall}
      </div>
    );
  if (style === "classic")
    return (
      <div className="flex h-full flex-col gap-1 overflow-auto text-xs">
        <ol className="flex min-h-0 flex-1 flex-col justify-center gap-1">
          {steps.map(({ key, name, index, total }) => (
            <li key={key} className="flex flex-col items-center">
              {index > 0 && (
                <span className="text-text-muted">{percent(total, totals[index - 1])}</span>
              )}
              <span
                className="flex h-7 items-center justify-center rounded-full font-semibold text-text"
                style={{
                  width: `max(${first ? (total / first) * 90 : 0}%, 3rem)`,
                  backgroundColor: `color-mix(in srgb, ${colorAt(index)} 45%, transparent)`,
                }}
              >
                {cell(totals, index)}
              </span>
              <span className="text-text-muted">{name}</span>
            </li>
          ))}
        </ol>
        {overall}
      </div>
    );
  if (style === "path")
    return (
      <div className="flex h-full flex-col justify-center gap-3 overflow-auto text-xs">
        <ol className="flex">
          {steps.map(({ key, name, index, total }) => {
            const before = totals[index - 1];
            return (
              <li key={key} className="min-w-28 flex-1">
                <span
                  className="flex h-14 flex-col items-center justify-center px-5 text-text"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${colorAt(index)} 40%, transparent)`,
                    clipPath:
                      "polygon(0 0, calc(100% - 14px) 0, 100% 50%, calc(100% - 14px) 100%, 0 100%, 14px 50%)",
                  }}
                >
                  <span className="text-base font-semibold">{cell(totals, index)}</span>
                  <span className="max-w-full truncate" title={name}>
                    {name}
                  </span>
                </span>
                {before !== undefined && (
                  <span className="block pt-1 text-center text-text-muted">
                    {t("dashboards.conversion.drop", {
                      count: count(before - total),
                      percent: percent(before - total, before),
                    })}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        <p className="text-center text-sm">
          {t("dashboards.conversion.dropRate", { value: percent(first - last, first) })}
        </p>
      </div>
    );
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto">
      <div className="flex shrink-0 items-end gap-4">
        <ol className="flex h-28 min-w-0 flex-1 items-end gap-2 text-xs">
          {steps.map(({ key, name, index, total }) => (
            <li key={key} className="flex h-full min-w-0 flex-1 flex-col justify-end text-center">
              <span className="font-semibold">
                {index > 0 && (
                  <span className="mr-1 font-normal text-text-muted">
                    {percent(total, totals[index - 1])} <span aria-hidden>→</span>
                  </span>
                )}
                {cell(totals, index)}
              </span>
              <span
                aria-hidden
                className="block w-full shrink"
                style={{
                  height: `max(${first ? (total / first) * 65 : 0}%, 2px)`,
                  backgroundColor: colorAt(index),
                }}
              />
              <span className="truncate pt-1 text-text-muted" title={name}>
                {name}
              </span>
            </li>
          ))}
        </ol>
        <div className="shrink-0 pb-5 text-center">
          <p className="text-xs text-text-muted">{t("dashboards.conversion.rate")}</p>
          <p className="text-2xl font-semibold">{rate}</p>
        </div>
      </div>
      {table(false)}
    </div>
  );
}
