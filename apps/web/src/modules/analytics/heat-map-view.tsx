"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { sumAmounts } from "@crm/core/records/decimal";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  colorAt,
  Element,
  EmptyComponent,
  type RecordsLink,
  useComponentPresenter,
} from "./chart-parts";
import type { CohortResult } from "./port";

const keyOf = (key: string | null) => key ?? "\u0000";
const shade = (share: number) =>
  `color-mix(in srgb, var(--color-chart-1) ${Math.round(8 + 62 * share)}%, transparent)`;

interface Props {
  component: DashboardComponent;
  result: CohortResult;
  link: RecordsLink | null;
}
/** What every cell of two groupings says, and where it leads. */
function useCells({ component, result, link }: Props) {
  const t = useUiTranslations();
  const presenter = useComponentPresenter(result, component);
  return {
    presenter,
    columns: result.columns.map((column) => presenter.column(result, column)),
    rows: result.rows.map((row) => {
      const name = presenter.group(result.grouping, row);
      return {
        key: keyOf(row.key),
        name,
        amount: row.amount,
        cells: result.columns.map((column, index) => {
          const cell = row.cells[index];
          if (!cell || cell.count === 0) return null;
          return {
            key: keyOf(column.key),
            amount: cell.amount,
            text: presenter.brief(0, result.measure, cell.amount),
            href: link?.({ group: row.key, breakdown: cell.key }) ?? null,
            label: t("dashboards.element", {
              name: t("dashboards.cell", { row: name, column: presenter.column(result, column) }),
              value: presenter.amount(result.measure, cell.amount),
            }),
          };
        }),
      };
    }),
  };
}

/** Rows by columns; the stronger the colour, the higher the number. */
export function HeatMap(props: Props) {
  const { component, result } = props;
  const { presenter, columns, rows } = useCells(props);
  const amounts = rows.flatMap((row) => row.cells.flatMap((cell) => cell?.amount ?? []));
  if (!amounts.length) return <EmptyComponent />;
  const high = Math.max(0, ...amounts);
  const low = Math.min(0, ...amounts);
  const write = (value: number) => presenter.brief(0, result.measure, value);
  return (
    <div className="flex h-full min-h-0 gap-3 text-xs">
      <div className="min-w-0 flex-1 overflow-auto">
        <table aria-label={component.title} className="w-full border-separate border-spacing-0.5">
          <thead className="text-text-muted">
            <tr>
              <th scope="col" className="pb-1 text-left font-semibold">
                {presenter.grouping(result.grouping)}
              </th>
              <th colSpan={columns.length} scope="colgroup" className="pb-1 font-semibold">
                {presenter.grouping(result.breakdown)}
              </th>
            </tr>
            <tr>
              <td />
              {columns.map((name, index) => (
                <th
                  key={keyOf(result.columns[index]?.key ?? null)}
                  scope="col"
                  className="max-w-28 truncate px-1 pb-1 font-normal"
                  title={name}
                >
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th
                  scope="row"
                  className="max-w-40 truncate pr-2 text-left font-normal text-text-muted"
                  title={row.name}
                >
                  {row.name}
                </th>
                {row.cells.map((cell, index) =>
                  cell ? (
                    <td
                      key={cell.key}
                      className="whitespace-nowrap rounded-sm px-2 py-1.5 text-center"
                      style={{
                        backgroundColor: shade(((cell.amount ?? 0) - low) / (high - low || 1)),
                      }}
                    >
                      <Element href={cell.href} label={cell.label}>
                        {cell.text}
                      </Element>
                    </td>
                  ) : (
                    <td
                      key={keyOf(result.columns[index]?.key ?? null)}
                      className="bg-surface-2/40"
                    />
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex shrink-0 gap-1 text-text-muted" aria-hidden>
        <span
          className="w-3 rounded-sm"
          style={{ background: `linear-gradient(to top, ${shade(0)}, ${shade(1)})` }}
        />
        <span className="flex flex-col justify-between">
          <span>{write(high)}</span>
          <span>{write(low)}</span>
        </span>
      </div>
    </div>
  );
}

/** Bars made of parts, one colour per value of the second grouping. */
export function StackedBars(props: Props) {
  const { component, result } = props;
  const t = useUiTranslations();
  const { presenter, columns, rows } = useCells(props);
  const parts = rows.map((row) => row.cells.map((cell) => Math.max(0, cell?.amount ?? 0)));
  const sums = parts.map((list) => sumAmounts(list));
  const highest = Math.max(0, ...sums);
  if (!highest) return <EmptyComponent />;
  const upright = component.type === "column";
  const negative = rows.some((row) => row.cells.some((cell) => (cell?.amount ?? 0) < 0));
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 text-xs">
      <ul className="flex max-h-9 shrink-0 flex-wrap gap-x-3 overflow-y-auto" aria-hidden>
        {columns.map((name, index) => (
          <li key={keyOf(result.columns[index]?.key ?? null)} className="flex items-center gap-1">
            <span
              className="inline-block size-2.5 rounded-full"
              style={{ backgroundColor: colorAt(index) }}
            />
            {name}
          </li>
        ))}
      </ul>
      <ul
        className={
          upright
            ? "flex min-h-0 flex-1 gap-2 overflow-x-auto"
            : "min-h-0 flex-1 space-y-1.5 overflow-y-auto"
        }
      >
        {rows.map((row, at) => (
          <li
            key={row.key}
            className={
              upright
                ? "flex min-w-14 max-w-32 flex-1 flex-col items-center"
                : "flex items-center gap-2"
            }
          >
            {!upright && (
              <span
                className="w-1/4 shrink-0 truncate text-text-muted"
                title={row.name}
                aria-hidden
              >
                {row.name}
              </span>
            )}
            {upright && (
              <span className="font-semibold" aria-hidden>
                {presenter.brief(0, result.measure, row.amount)}
              </span>
            )}
            <span
              className={
                upright
                  ? "flex min-h-0 w-3/4 flex-1 flex-col-reverse border-b border-text-muted"
                  : "flex h-6 min-w-0 flex-1"
              }
            >
              {row.cells.map((cell, index) => {
                const size = `${((parts[at]?.[index] ?? 0) / highest) * 100}%`;
                return cell && (cell.amount ?? 0) > 0 ? (
                  <Element
                    key={cell.key}
                    href={cell.href}
                    label={cell.label}
                    className="block shrink-0"
                    style={{
                      backgroundColor: colorAt(index),
                      ...(upright ? { height: size } : { width: size }),
                    }}
                  >
                    <span className="block size-full" title={cell.label} />
                  </Element>
                ) : null;
              })}
            </span>
            {upright ? (
              <span
                className="h-8 w-full overflow-hidden px-0.5 pt-1 text-center leading-4 text-text-muted [overflow-wrap:anywhere]"
                title={row.name}
                aria-hidden
              >
                {row.name}
              </span>
            ) : (
              <span className="shrink-0 font-semibold" aria-hidden>
                {presenter.brief(0, result.measure, row.amount)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {negative && <p className="text-text-muted">{t("dashboards.negativeParts")}</p>}
    </div>
  );
}
