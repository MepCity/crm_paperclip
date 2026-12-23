"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { type ReactNode, useMemo } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import type { ExpectedBand } from "./anomaly";
import {
  changePercent,
  componentTitle,
  createComponentPresenter,
  dayRange,
  isEmptyResult,
  periodLabel,
} from "./labels";
import type { CohortResult, ComponentResult, ReadyResult, RecordsRequest } from "./port";

const COLORS = ["#1f6be8", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#06b6d4", "#64748b"];
const FLAGGED = "#dc2626";
const colorAt = (index: number) => COLORS[index % COLORS.length];

export type RecordsLink = (request: Omit<RecordsRequest, "component" | "period">) => string;

/** A chart element that opens its records; plain while the component is only a draft. */
function Element({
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

/** Round axis steps around the data, always including zero. */
export function axisTicks(amounts: readonly number[]): number[] {
  const low = Math.min(0, ...amounts);
  const high = Math.max(0, ...amounts);
  const span = high - low || 1;
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = ([1, 2, 5, 10].find((factor) => factor * power * 4 >= span) ?? 10) * power;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
  return Array.from({ length: last - first + 1 }, (_, index) =>
    Number(((first + index) * step).toPrecision(12)),
  );
}

interface Item {
  key: string;
  label: string;
  amount: number | null;
  text: string;
  href: string | null;
  /** What was expected of this period. */
  band?: ExpectedBand | null;
}

/** Vertical axis, columns or a line, and labels; many groups scroll sideways. */
function AxisChart({
  items,
  type,
  tickText,
}: {
  items: readonly Item[];
  type: "column" | "line" | "waterfall";
  tickText(value: number): string;
}) {
  let running = 0;
  const bars = items.map((item) => {
    if (type !== "waterfall") return { from: 0, to: item.amount };
    const from = running;
    running += item.amount ?? 0;
    return { from, to: item.amount === null ? null : running };
  });
  const ticks = axisTicks([
    ...bars.flatMap(({ from, to }) => (to === null ? [] : [from, to])),
    ...items.flatMap(({ band }) => (band ? [band.low, band.high] : [])),
  ]);
  const low = ticks[0] as number;
  const high = ticks.at(-1) as number;
  const top = (value: number) => ((high - value) / (high - low)) * 100;
  const left = (index: number) => ((index + 0.5) / items.length) * 100;
  // A missing value interrupts the line instead of drawing a zero.
  const lines: string[][] = [[]];
  items.forEach((item, index) => {
    if (item.amount === null) lines.push([]);
    else lines.at(-1)?.push(`${left(index)},${top(item.amount)}`);
  });
  const areas: { index: number; band: ExpectedBand }[][] = [[]];
  items.forEach(({ band }, index) => {
    if (band) areas.at(-1)?.push({ index, band });
    else areas.push([]);
  });
  return (
    <div className="flex h-full min-h-0 gap-2 text-xs text-text-muted">
      <div className="relative mb-10 w-16 shrink-0" aria-hidden>
        {ticks.map((tick) => (
          <span
            key={tick}
            className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
            style={{ top: `${top(tick)}%` }}
          >
            {tickText(tick)}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
        <div
          className="relative h-full"
          style={{ minWidth: `${items.length * (type === "line" ? 28 : 52)}px` }}
        >
          <div className="absolute inset-x-0 top-0 bottom-10">
            {ticks.map((tick) => (
              <div
                key={tick}
                aria-hidden
                className={`absolute inset-x-0 border-t ${tick === 0 ? "border-text-muted" : "border-border"}`}
                style={{ top: `${top(tick)}%` }}
              />
            ))}
            {type === "line" && (
              <svg
                aria-hidden="true"
                className="absolute inset-0 size-full overflow-visible"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                {areas
                  .filter((area) => area.length > 1)
                  .map((area) => (
                    <polygon
                      key={area[0]?.index}
                      points={[
                        ...area.map(({ index, band }) => `${left(index)},${top(band.high)}`),
                        ...area
                          .map(({ index, band }) => `${left(index)},${top(band.low)}`)
                          .reverse(),
                      ].join(" ")}
                      fill={COLORS[0]}
                      opacity="0.12"
                    />
                  ))}
                {lines
                  .filter((points) => points.length > 1)
                  .map((points) => (
                    <polyline
                      key={points[0]}
                      points={points.join(" ")}
                      fill="none"
                      stroke={COLORS[0]}
                      strokeWidth="2"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
              </svg>
            )}
            {items.map((item, index) => {
              const bar = bars[index] as (typeof bars)[number];
              if (bar.to === null) return null;
              const upper = top(Math.max(bar.from, bar.to));
              const lower = top(Math.min(bar.from, bar.to));
              return (
                <Element
                  key={item.key}
                  href={item.href}
                  label={item.text}
                  className="group absolute block"
                  style={
                    type === "line"
                      ? {
                          left: `calc(${left(index)}% - 6px)`,
                          top: `calc(${top(bar.to)}% - 6px)`,
                          width: 12,
                          height: 12,
                          borderRadius: 6,
                          backgroundColor: item.band?.flag ? FLAGGED : (COLORS[0] as string),
                        }
                      : {
                          left: `${((index + 0.15) / items.length) * 100}%`,
                          width: `${70 / items.length}%`,
                          top: `${upper}%`,
                          height: `max(${lower - upper}%, 2px)`,
                          backgroundColor: colorAt(
                            type === "waterfall" ? ((item.amount ?? 0) < 0 ? 4 : 1) : index,
                          ) as string,
                        }
                  }
                >
                  {type !== "line" && (
                    <span
                      aria-hidden
                      className="absolute bottom-full left-1/2 -translate-x-1/2 whitespace-nowrap text-text group-hover:hidden"
                    >
                      {item.amount === null ? "" : tickText(item.amount)}
                    </span>
                  )}
                  <span
                    aria-hidden
                    className="absolute bottom-full left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded border border-border bg-surface px-1 text-text group-hover:block"
                  >
                    {item.text}
                  </span>
                </Element>
              );
            })}
          </div>
          <div className="absolute inset-x-0 bottom-0 flex h-9" aria-hidden>
            {items.map((item) => (
              <span
                key={item.key}
                title={item.label}
                className="min-w-0 flex-1 overflow-hidden px-0.5 text-center leading-4 [overflow-wrap:anywhere]"
              >
                {item.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Rows of label, bar and value: horizontal bars and funnels. */
function BarRows({
  items,
  funnel,
  valueText,
}: {
  items: readonly Item[];
  funnel: boolean;
  valueText(item: Item): string;
}) {
  const amounts = items.map((item) => item.amount ?? 0);
  const low = funnel ? 0 : Math.min(0, ...amounts);
  const span = Math.max(0, ...amounts) - low || 1;
  return (
    <ul className="h-full space-y-1.5 overflow-y-auto text-xs">
      {items.map((item, index) => {
        const amount = item.amount ?? 0;
        const width = (Math.abs(amount) / span) * 100;
        return (
          <li key={item.key} className="flex items-center gap-2">
            <span
              className="w-1/4 shrink-0 truncate text-text-muted"
              title={item.label}
              aria-hidden
            >
              {item.label}
            </span>
            <span className="relative h-6 min-w-0 flex-1">
              <Element
                href={item.href}
                label={item.text}
                className="absolute inset-y-0 block"
                style={{
                  left: funnel
                    ? `${(100 - width) / 2}%`
                    : `${((Math.min(0, amount) - low) / span) * 100}%`,
                  width: `max(${width}%, 2px)`,
                  backgroundColor: colorAt(funnel ? index : 0) as string,
                }}
              />
            </span>
            <span className="shrink-0 text-right font-semibold text-text" aria-hidden>
              {valueText(item)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Slices({
  items,
  total,
  donut,
  shareText,
}: {
  items: readonly (Item & { rest?: boolean })[];
  total: number;
  donut: boolean;
  shareText(item: Item, share: number): string;
}) {
  const t = useUiTranslations();
  const complete = items.every((item) => (item.amount ?? 0) > 0);
  // Shares of a whole need a whole: negative values would make them meaningless.
  const drawable = items.every((item) => (item.amount ?? 0) >= 0) && total > 0;
  let turned = 0;
  const radius = donut ? 40 : 25;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="flex h-full min-h-0 items-center justify-around gap-4">
      {drawable && (
        <svg viewBox="0 0 100 100" className="h-full max-h-56 min-h-24 shrink-0" aria-hidden="true">
          {items.map((item, index) => {
            const share = (item.amount ?? 0) / total;
            const offset = -turned * circumference;
            turned += share;
            return (
              <circle
                key={item.key}
                cx="50"
                cy="50"
                r={radius}
                fill="none"
                stroke={colorAt(index)}
                strokeWidth={donut ? 16 : 50}
                strokeDasharray={`${share * circumference} ${circumference}`}
                strokeDashoffset={offset}
                transform="rotate(-90 50 50)"
              />
            );
          })}
        </svg>
      )}
      <ul className="max-h-full space-y-1 overflow-y-auto text-xs">
        {items.map((item, index) => (
          <li key={item.key}>
            <Element href={item.href} label={item.text} className="flex items-center gap-1.5">
              <span
                className="inline-block size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: colorAt(index) }}
                aria-hidden
              />
              {item.label} {drawable ? shareText(item, (item.amount ?? 0) / total) : item.text}
            </Element>
          </li>
        ))}
        {!complete && <li className="text-text-muted">{t("dashboards.negativeSlices")}</li>}
      </ul>
    </div>
  );
}

function TargetMeter({
  amount,
  target,
  text,
  href,
  readyMade,
  label,
}: {
  amount: number;
  target: number | null;
  text(value: number): string;
  href: string | null;
  readyMade: boolean;
  label: string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const ratio = target ? amount / target : 0;
  const arc = Math.PI * 65;
  return (
    <div className="flex h-full flex-col items-center justify-center">
      <svg viewBox="0 0 200 100" className="min-h-0 w-48 flex-1" aria-hidden="true">
        {[arc, target ? arc * Math.min(1, Math.max(0, ratio)) : 0].map((length, index) => (
          <path
            key={index === 0 ? "track" : "achieved"}
            d="M 35 90 A 65 65 0 0 1 165 90"
            fill="none"
            stroke={index === 0 ? "var(--color-border)" : COLORS[1]}
            strokeWidth="14"
            strokeDasharray={`${length} ${arc}`}
            // A round cap would paint a dot for zero.
            strokeLinecap="butt"
          />
        ))}
      </svg>
      <Element href={href} label={label} className="text-xl font-semibold text-text">
        {text(amount)}
      </Element>
      {target ? (
        <>
          <span className="text-xs text-text-muted">
            {t("modules.analytics.targetFormatted", { amount: text(target) })} ·{" "}
            {formatNumber(Math.round(ratio * 1000) / 10, format)} %
          </span>
          <span className="text-xs text-text-muted">
            {t("modules.analytics.remaining", { count: text(Math.max(0, target - amount)) })}
          </span>
        </>
      ) : (
        <span className="text-center text-xs text-text-muted">
          {t("dashboards.noTarget")}
          {readyMade && ` · ${t("dashboards.noTargetHint")}`}
        </span>
      )}
    </div>
  );
}

function useComponentPresenter(result: ComponentResult) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  return useMemo(() => {
    const context = {
      module: result.state === "ready" || result.state === "cohort" ? result.module : "",
      ownerNames: result.state === "unavailable" ? {} : result.ownerNames,
      currency: result.state === "unavailable" ? null : result.currency,
      relations: (result.state === "ready" && result.relations) || [],
    };
    return createComponentPresenter(context, t, display, format);
  }, [result, t, display, format]);
}

function MonitorTable({
  result,
  readyMade,
  link,
}: {
  result: Extract<ComponentResult, { state: "monitor" }>;
  readyMade: boolean;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result);
  const month = (key: string) =>
    new Intl.DateTimeFormat(format.language === "tr" ? "tr-TR" : "en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${key}T00:00:00Z`));
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border">
            <td />
            {result.months.map((key) => (
              <th key={key} scope="col" className="py-1.5 pl-2 text-right font-semibold">
                {month(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.lines.map((line, row) => {
            const title = componentTitle(line.title, readyMade, t);
            return (
              <tr key={line.title} className="border-b border-border/40 last:border-b-0">
                <th scope="row" className="py-1.5 text-left font-normal text-text-muted">
                  {title}
                </th>
                {line.hidden && (
                  <td colSpan={result.months.length} className="pl-2 text-right text-text-muted">
                    {t("dashboards.unavailable.line")}
                  </td>
                )}
                {(line.hidden ? [] : line.amounts).map((amount, index) => {
                  const key = result.months[index] as string;
                  const text = presenter.amount(line.measure, amount);
                  return (
                    <td key={key} className="py-1.5 pl-2 text-right font-semibold">
                      <Element
                        href={link?.({ row, group: key }) ?? null}
                        label={t("dashboards.element", {
                          name: `${title}, ${month(key)}`,
                          value: text,
                        })}
                      >
                        {text}
                      </Element>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Rows by columns; the darker a cell, the closer it is to the highest one. */
function CohortTable({ result, link }: { result: CohortResult; link: RecordsLink | null }) {
  const t = useUiTranslations();
  const presenter = useComponentPresenter(result);
  const amount = (value: number | null) => presenter.amount(result.measure, value);
  const highest = Math.max(
    0,
    ...result.rows.flatMap((row) => row.cells.map((cell) => cell?.amount ?? 0)),
  );
  const keyOf = (key: string | null) => key ?? "\u0000";
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border text-text-muted">
            <th scope="col" className="py-1.5 text-left">
              {presenter.grouping(result.grouping)}
            </th>
            {result.columns.map((column) => (
              <th key={keyOf(column.key)} scope="col" className="px-2 py-1.5 text-right">
                {presenter.column(result, column)}
              </th>
            ))}
            <th scope="col" className="py-1.5 pl-2 text-right">
              {t("dashboards.total")}
            </th>
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row) => {
            const name = presenter.group(result.grouping, row);
            return (
              <tr key={keyOf(row.key)} className="border-b border-border/40">
                <th scope="row" className="py-1.5 text-left font-normal">
                  {name}
                </th>
                {result.columns.map((column, index) => {
                  const cell = row.cells[index];
                  if (!cell) return <td key={keyOf(column.key)} />;
                  const share = highest > 0 ? Math.max(0, cell.amount ?? 0) / highest : 0;
                  return (
                    <td
                      key={keyOf(column.key)}
                      className="px-2 py-1.5 text-right"
                      style={{ backgroundColor: `rgb(31 107 232 / ${0.45 * share})` }}
                    >
                      <Element
                        href={link?.({ group: row.key, breakdown: cell.key }) ?? null}
                        label={t("dashboards.element", {
                          name: t("dashboards.cell", {
                            row: name,
                            column: presenter.column(result, column),
                          }),
                          value: amount(cell.amount),
                        })}
                      >
                        {amount(cell.amount)}
                      </Element>
                    </td>
                  );
                })}
                <td className="py-1.5 pl-2 text-right font-semibold">
                  <Element
                    href={(row.count > 0 && link?.({ group: row.key })) || null}
                    label={t("dashboards.element", { name, value: amount(row.amount) })}
                  >
                    {amount(row.amount)}
                  </Element>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="py-1.5">{t("dashboards.total")}</td>
            {result.columns.map((column, index) => (
              <td key={keyOf(column.key)} className="px-2 py-1.5 text-right">
                {result.totals && amount(result.totals[index] ?? null)}
              </td>
            ))}
            <td className="py-1.5 pl-2 text-right">{amount(result.amount)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Every group as a point between two measures, with lines at their averages. */
function Quadrant({
  result,
  grouping,
  link,
}: {
  result: ReadyResult;
  grouping: NonNullable<ReadyResult["grouping"]>;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result);
  const { measure, second } = result;
  if (!second) return null;
  const points = result.points.flatMap((point, index) => {
    const x = second.amounts[index] ?? null;
    return x === null || point.amount === null ? [] : [{ point, x, y: point.amount }];
  });
  if (!points.length) return <EmptyComponent />;
  const mean = (values: readonly number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  const middle = { x: mean(points.map(({ x }) => x)), y: mean(points.map(({ y }) => y)) };
  const xTicks = axisTicks(points.map(({ x }) => x));
  const yTicks = axisTicks(points.map(({ y }) => y));
  const place = (ticks: readonly number[], value: number) => {
    const low = ticks[0] as number;
    return ((value - low) / ((ticks.at(-1) as number) - low)) * 100;
  };
  const left = (value: number) => place(xTicks, value);
  const top = (value: number) => 100 - place(yTicks, value);
  const tick = (value: number) => formatNumber(value, format);
  return (
    <div className="flex h-full min-h-0 flex-col text-xs text-text-muted">
      <span className="truncate pb-1" title={presenter.measure(measure)}>
        ↑ {presenter.measure(measure)}
      </span>
      <div className="flex min-h-0 flex-1 gap-2">
        <div className="relative mb-5 w-16 shrink-0" aria-hidden>
          {yTicks.map((value) => (
            <span
              key={value}
              className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
              style={{ top: `${top(value)}%` }}
            >
              {tick(value)}
            </span>
          ))}
        </div>
        <div className="relative mr-8 min-w-0 flex-1">
          <div className="absolute inset-x-0 top-0 bottom-5 border-b border-l border-text-muted">
            <span
              role="img"
              aria-label={t("dashboards.average", {
                value: presenter.amount(second.measure, middle.x),
              })}
              title={t("dashboards.average", { value: presenter.amount(second.measure, middle.x) })}
              className="absolute inset-y-0 border-l border-dashed border-text-muted"
              style={{ left: `${left(middle.x)}%` }}
            />
            <span
              role="img"
              aria-label={t("dashboards.average", { value: presenter.amount(measure, middle.y) })}
              title={t("dashboards.average", { value: presenter.amount(measure, middle.y) })}
              className="absolute inset-x-0 border-t border-dashed border-text-muted"
              style={{ top: `${top(middle.y)}%` }}
            />
            {points.map(({ point, x, y }) => {
              const name = presenter.group(grouping, point);
              const text = t("dashboards.pair", {
                name,
                first: `${presenter.measure(measure)} ${presenter.amount(measure, y)}`,
                second: `${presenter.measure(second.measure)} ${presenter.amount(second.measure, x)}`,
              });
              return (
                <Element
                  key={point.key ?? "\u0000"}
                  href={link?.({ group: point.key }) ?? null}
                  label={text}
                  className="group absolute block size-3 rounded-full"
                  style={{
                    left: `calc(${left(x)}% - 6px)`,
                    top: `calc(${top(y)}% - 6px)`,
                    backgroundColor: colorAt(
                      (y >= middle.y ? 0 : 2) + (x >= middle.x ? 0 : 1),
                    ) as string,
                  }}
                >
                  <span
                    aria-hidden
                    className={`absolute top-1/2 max-w-32 -translate-y-1/2 truncate whitespace-nowrap text-text group-hover:hidden ${left(x) > 70 ? "right-full mr-1" : "left-full ml-1"}`}
                  >
                    {name}
                  </span>
                  <span
                    aria-hidden
                    className={`absolute bottom-full z-10 hidden whitespace-nowrap rounded border border-border bg-surface px-1 text-text group-hover:block ${left(x) > 50 ? "right-0" : "left-0"}`}
                  >
                    {text}
                  </span>
                </Element>
              );
            })}
          </div>
          <div className="absolute inset-x-0 bottom-0 h-4" aria-hidden>
            {xTicks.map((value) => (
              <span
                key={value}
                className="absolute -translate-x-1/2 whitespace-nowrap"
                style={{ left: `${left(value)}%` }}
              >
                {tick(value)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <span className="truncate pt-1 text-right" title={presenter.measure(second.measure)}>
        {presenter.measure(second.measure)} →
      </span>
    </div>
  );
}

function Drawing({
  component,
  result,
  link,
  readyMade,
  title,
}: {
  component: DashboardComponent;
  result: ReadyResult;
  link: RecordsLink | null;
  readyMade: boolean;
  title: string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result);
  const amount = (value: number | null) => presenter.amount(result.measure, value);
  const percent = (share: number) => formatNumber(Math.round(share * 10000) / 100, format);

  if (component.type === "kpi") {
    const change = changePercent(result);
    const previous = result.previous;
    return (
      <div className="flex h-full flex-col items-center justify-center">
        <Element
          href={link?.({}) ?? null}
          label={t("dashboards.element", { name: title, value: amount(result.amount) })}
          className="text-3xl font-semibold tracking-tight text-text"
        >
          {amount(result.amount)}
        </Element>
        {change !== null && (
          <span
            className={`mt-1 text-xs font-semibold ${change < 0 ? "text-danger" : "text-success"}`}
          >
            {change < 0 ? "▼" : "▲"} {formatNumber(Math.abs(change), format)} %
          </span>
        )}
        {previous && (
          <Element
            href={link?.({ previous: true }) ?? null}
            label={t("dashboards.previous", {
              period: dayRange(previous.range, t, format),
              value: amount(previous.amount),
            })}
            className="mt-1 text-xs text-text-muted"
          >
            {t("dashboards.previous", {
              period: dayRange(previous.range, t, format),
              value: amount(previous.amount),
            })}
          </Element>
        )}
      </div>
    );
  }
  if (component.type === "target")
    return (
      <TargetMeter
        amount={result.amount ?? 0}
        target={component.target}
        text={amount}
        href={link?.({}) ?? null}
        readyMade={readyMade}
        label={t("dashboards.element", { name: title, value: amount(result.amount) })}
      />
    );

  const { grouping } = result;
  if (!grouping) return <EmptyComponent />;
  if (result.second) return <Quadrant result={result} grouping={grouping} link={link} />;
  const items = result.points.map((point, index): Item => {
    const label = presenter.group(grouping, point);
    const text = t("dashboards.element", { name: label, value: amount(point.amount) });
    const band = result.bands?.[index] ?? null;
    return {
      key: point.key ?? "\u0000",
      label,
      amount: point.amount,
      band,
      text: band?.flag
        ? t(`dashboards.anomalyText.${band.flag}`, {
            text,
            low: amount(band.low),
            high: amount(band.high),
          })
        : text,
      href: link && point.count > 0 ? link({ group: point.key }) : null,
    };
  });
  if (component.type === "table")
    return (
      <div className="h-full overflow-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th scope="col" className="py-1.5 text-left">
                {presenter.grouping(grouping)}
              </th>
              <th scope="col" className="py-1.5 pl-2 text-right">
                {presenter.measure(result.measure)}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={item.key} className="border-b border-border/40">
                <td className="py-1.5">
                  {component.order === "value_desc" && `${index + 1}. `}
                  {item.label}
                </td>
                <td className="py-1.5 pl-2 text-right font-semibold">
                  <Element href={item.href} label={item.text}>
                    {amount(item.amount)}
                  </Element>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {result.rest && result.rest.amount !== null && (
              <tr className="text-text-muted">
                <td className="py-1.5">{t("dashboards.rest", { count: result.rest.groups })}</td>
                <td className="py-1.5 pl-2 text-right">{amount(result.rest.amount)}</td>
              </tr>
            )}
            <tr className="font-semibold">
              <td className="py-1.5">{t("dashboards.total")}</td>
              <td className="py-1.5 pl-2 text-right">{amount(result.amount)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  if (component.type === "pie" || component.type === "donut") {
    const { rest } = result;
    const slices = rest?.amount
      ? [
          ...items,
          {
            key: "\u0001",
            label: t("dashboards.rest", { count: rest.groups }),
            amount: rest.amount,
            text: amount(rest.amount),
            href: null,
          },
        ]
      : items;
    return (
      <Slices
        items={slices}
        total={slices.reduce((sum, item) => sum + (item.amount ?? 0), 0)}
        donut={component.type === "donut"}
        shareText={(item, share) =>
          t("dashboards.share", { value: amount(item.amount), percent: percent(share) })
        }
      />
    );
  }
  if (component.type === "bar" || component.type === "funnel") {
    const first = items[0]?.amount;
    return (
      <BarRows
        items={items}
        funnel={component.type === "funnel"}
        valueText={(item) =>
          component.type === "funnel" && first && first > 0 && item.amount !== null
            ? t("dashboards.share", {
                value: amount(item.amount),
                percent: percent(item.amount / first),
              })
            : amount(item.amount)
        }
      />
    );
  }
  return (
    <AxisChart
      items={items}
      type={
        component.type === "waterfall"
          ? "waterfall"
          : component.type === "line" || component.type === "anomaly"
            ? "line"
            : "column"
      }
      // Room is short above a column; pointing at it shows the exact value.
      tickText={(value) =>
        formatNumber(Number(value.toFixed(Math.abs(value) >= 1000 ? 0 : 2)), format)
      }
    />
  );
}

/** One computed component: numbers, chart, what they cover, or why there is nothing to see. */
export function ComponentView({
  component,
  result,
  readyMade = false,
  period,
  link = null,
}: {
  component: DashboardComponent;
  result: ComponentResult | undefined;
  readyMade?: boolean;
  /** The period chosen for the whole dashboard. */
  period: DashboardComponent["period"];
  /** Null while the component is only a draft. */
  link?: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  if (!result)
    return (
      <p role="status" className="m-auto text-xs text-text-muted">
        {t("dashboards.card.loading")}
      </p>
    );
  if (result.state === "unavailable")
    return (
      <p role="alert" className="m-auto px-3 text-center text-xs text-text-muted">
        {t(`dashboards.unavailable.${result.reason}`)}
      </p>
    );
  const title = componentTitle(component.title, readyMade, t);
  const applied = period ?? component.period;
  const shownGroups =
    result.state === "ready"
      ? result.points.length
      : result.state === "cohort"
        ? result.rows.length
        : 0;
  const unplaced =
    result.state === "ready" && result.second
      ? result.points.filter(
          (point, index) => point.amount === null || result.second?.amounts[index] == null,
        ).length
      : 0;
  const notes = [
    applied && result.range
      ? typeof applied === "string"
        ? `${periodLabel(applied, t, format)} (${dayRange(result.range, t, format)})`
        : dayRange(result.range, t, format)
      : null,
    result.currency ? t("dashboards.currency", { code: result.currency }) : null,
    result.state !== "monitor" && result.rest
      ? t(component.type === "anomaly" ? "dashboards.lastNote" : "dashboards.restNote", {
          shown: shownGroups,
          total: shownGroups + result.rest.groups,
        })
      : null,
    result.state === "cohort" && result.hiddenColumns
      ? t("dashboards.columnsNote", {
          shown: result.columns.length,
          total: result.columns.length + result.hiddenColumns,
        })
      : null,
    result.state === "ready" && result.bands?.length
      ? result.bands.some((band) => band)
        ? t("dashboards.anomalies", { count: result.bands.filter((band) => band?.flag).length })
        : t("dashboards.fewPeriods")
      : null,
    result.state === "ready" && result.second && unplaced
      ? t("dashboards.noPlace", { count: unplaced })
      : null,
  ].filter((note) => note !== null);
  return (
    <>
      <div className="min-h-0 flex-1">
        {isEmptyResult(component, result) && component.type !== "target" ? (
          <EmptyComponent />
        ) : result.state === "monitor" ? (
          <MonitorTable result={result} readyMade={readyMade} link={link} />
        ) : result.state === "cohort" ? (
          <CohortTable result={result} link={link} />
        ) : (
          <Drawing
            component={component}
            result={result}
            link={link}
            readyMade={readyMade}
            title={title}
          />
        )}
      </div>
      {notes.length > 0 && (
        <p className="truncate pt-2 text-xs text-text-muted" title={notes.join(" · ")}>
          {notes.join(" · ")}
        </p>
      )}
    </>
  );
}
