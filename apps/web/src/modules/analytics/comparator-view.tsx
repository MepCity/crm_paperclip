"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { colorAt, Element, type RecordsLink, useComponentPresenter } from "./chart-parts";
import { comparedName } from "./labels";
import type { ComparatorResult } from "./port";

/** Difference in percent, with one digit; null when there is nothing to compare with. */
export const changeOf = (value: number | null, base: number | null | undefined) =>
  value === null || !base ? null : Math.round(((value - base) / Math.abs(base)) * 1000) / 10;

/** People, roles, periods or picklist values side by side, one line per parameter. */
export function ComparatorView({
  component,
  result,
  link,
}: {
  component: DashboardComponent;
  result: ComparatorResult;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const presenter = useComponentPresenter(result, component);
  const names = result.columns.map((column) => comparedName(result, column, t, display, format));
  const style = component.style ?? "elegant";
  const inTime = result.by === "time" || result.by === "custom";

  const cell = (row: number, index: number) => {
    const line = result.lines[row];
    const found = line?.cells[index];
    const column = result.columns[index];
    if (!line || !found || !column) return null;
    const exact = presenter.amount(line.measure, found.amount);
    return {
      amount: found.amount,
      text: presenter.brief(row, line.measure, found.amount),
      label: t("dashboards.element", {
        name: t("dashboards.cell", { row: line.title, column: names[index] ?? "" }),
        value: exact,
      }),
      href: (found.count > 0 && link?.({ row, group: column.key })) || null,
    };
  };
  const number = (row: number, index: number) => {
    const shown = cell(row, index);
    return (
      shown && (
        <Element href={shown.href} label={shown.label}>
          {shown.text}
        </Element>
      )
    );
  };
  /** Periods are compared with the one before, everything else with the first column. */
  const change = (row: number, index: number) => {
    const base = inTime ? index - 1 : 0;
    const cells = result.lines[row]?.cells;
    if (index === 0 || !cells) return null;
    const percent = changeOf(cells[index]?.amount ?? null, cells[base]?.amount);
    if (percent === null) return null;
    const text = t("dashboards.change", {
      percent: `${percent > 0 ? "+" : ""}${formatNumber(percent, format)}`,
      name: names[base] ?? "",
    });
    return (
      <span
        role="img"
        aria-label={text}
        title={text}
        className={`ml-1 whitespace-nowrap text-2xs ${percent < 0 ? "text-danger" : percent > 0 ? "text-success" : "text-text-muted"}`}
      >
        {percent < 0 ? "▼" : percent > 0 ? "▲" : "="} {formatNumber(Math.abs(percent), format)}%
      </span>
    );
  };
  const hidden = (columns: number) => (
    <td
      colSpan={columns}
      className="border-l border-(--color-card-table-separator) px-3 text-center align-middle text-text-muted"
    >
      {t("dashboards.unavailable.line")}
    </td>
  );

  if (style === "classic") {
    const fourRows = result.columns.length === 4;
    return (
      <div className="-mx-4 h-full overflow-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-(--color-card-table-separator) text-text">
              <td className="px-4 py-2" />
              {result.lines.map((line, row) => (
                <th
                  // biome-ignore lint/suspicious/noArrayIndexKey: two parameters may be alike.
                  key={row}
                  scope="col"
                  className="border-l border-(--color-card-table-separator) px-3 py-2 text-center font-semibold"
                >
                  {line.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.columns.map((column, index) => (
              <tr
                key={column.key}
                className={`border-b border-(--color-card-table-separator) last:border-b-0 even:bg-(--color-card-table-stripe) ${fourRows ? "h-(--size-card-comparison-row-height)" : ""}`}
              >
                <th
                  scope="row"
                  className="px-4 py-2 text-left align-middle font-normal text-text-muted"
                >
                  {names[index]}
                </th>
                {result.lines.map((line, row) =>
                  line.hidden ? (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: two parameters may be alike.
                      key={row}
                      className="border-l border-(--color-card-table-separator) px-3 text-center align-middle text-text-muted"
                    >
                      {index === 0 && t("dashboards.unavailable.line")}
                    </td>
                  ) : (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: two parameters may be alike.
                      key={row}
                      className="border-l border-(--color-card-table-separator) px-3 py-2 text-center align-middle text-sm font-semibold text-text"
                    >
                      {number(row, index)}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (style === "sport")
    return (
      <div className="h-full space-y-3 overflow-auto text-xs">
        {result.lines.map((line, row) => {
          const highest = Math.max(0, ...line.cells.map(({ amount }) => Math.abs(amount ?? 0)));
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: two parameters may be alike.
            <section key={row} aria-label={line.title}>
              <h3 className="font-semibold">{line.title}</h3>
              {line.hidden ? (
                <p className="text-text-muted">{t("dashboards.unavailable.line")}</p>
              ) : (
                <ul className="space-y-1">
                  {result.columns.map((column, index) => {
                    const amount = line.cells[index]?.amount ?? null;
                    const share = highest ? Math.abs(amount ?? 0) / highest : 0;
                    return (
                      <li key={column.key} className="flex items-center gap-2">
                        <span className="w-1/4 shrink-0 truncate" title={names[index]}>
                          {names[index]}
                        </span>
                        <span aria-hidden className="h-4 min-w-0 flex-1 rounded bg-border/40">
                          <span
                            className="block h-full rounded"
                            style={{
                              width: `${share * 100}%`,
                              backgroundColor: colorAt((amount ?? 0) < 0 ? 4 : index),
                            }}
                          />
                        </span>
                        <span className="w-20 shrink-0 text-right font-semibold">
                          {number(row, index)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    );

  const fourRows = result.lines.length === 4;
  return (
    <div className="-mx-4 h-full overflow-auto">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-(--color-card-table-separator)">
            <td className="px-4 py-2" />
            {result.columns.map((column, index) => (
              <th
                key={column.key}
                scope="col"
                className="border-l border-(--color-card-table-separator) px-3 py-2 text-center font-semibold text-text"
              >
                {names[index]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.lines.map((line, row) => (
            <tr
              // biome-ignore lint/suspicious/noArrayIndexKey: two parameters may be alike.
              key={row}
              className={`border-b border-(--color-card-table-separator) last:border-b-0 even:bg-(--color-card-table-stripe) ${fourRows ? "h-(--size-card-comparison-row-height)" : ""}`}
            >
              <th
                scope="row"
                className="px-4 py-2 text-left align-middle font-normal text-text-muted"
              >
                {line.title}
              </th>
              {line.hidden
                ? hidden(result.columns.length)
                : result.columns.map((column, index) => (
                    <td
                      key={column.key}
                      className="border-l border-(--color-card-table-separator) px-3 py-2 text-center align-middle text-sm font-semibold text-text"
                    >
                      {number(row, index)}
                      {change(row, index)}
                    </td>
                  ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
