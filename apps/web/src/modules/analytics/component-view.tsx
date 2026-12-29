"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { AmountSum, SUM_PLACES, sumAmounts } from "@crm/core/records/decimal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import type { ExpectedBand } from "./anomaly";
import {
  BAD,
  CardLoadingBars,
  colorAt,
  Element,
  EmptyComponent,
  GOOD,
  type RecordsLink,
  useComponentPresenter,
} from "./chart-parts";
import { ComparatorView } from "./comparator-view";
import { ConversionView } from "./conversion-view";
import { HeatMap, StackedBars } from "./heat-map-view";
import {
  changeOf,
  changePercent,
  componentTitle,
  dayRange,
  isEmptyResult,
  measureName,
  periodName,
} from "./labels";
import { axisTicks } from "./plane";
import { PlaneView } from "./plane-view";
import type {
  CohortResult,
  ComponentFilterValue,
  ComponentResult,
  MeasureInfo,
  ReadyResult,
} from "./port";
import { StageView } from "./stage-view";

export type { RecordsLink } from "./chart-parts";

interface Item {
  key: string;
  label: string;
  amount: number | null;
  text: string;
  href: string | null;
  /** What was expected of this period. */
  band?: ExpectedBand | null;
  /** Colour of a period that is not as expected. */
  flagged?: string;
}
/** One line of a chart with several. */
interface Line {
  key: string;
  label: string;
  items: readonly Item[];
}

/** What a KPI is compared with, where a current period has a name for the one before. */
const PREVIOUS: Readonly<Record<string, "day" | "week" | "month" | "quarter" | "year">> = {
  today: "day",
  this_week: "week",
  this_month: "month",
  this_quarter: "quarter",
  this_year: "year",
};

/** Vertical axis, columns or a line, and labels; many groups scroll sideways. */
function AxisChart({
  items,
  series,
  type,
  tickText,
}: {
  items: readonly Item[];
  /** Several lines over the same periods, instead of the one of `items`. */
  series?: readonly Line[];
  type: "column" | "line" | "waterfall";
  tickText(value: number): string;
}) {
  const running = new AmountSum();
  let end = 0;
  const bars = items.map((item) => {
    if (type !== "waterfall") return { from: 0, to: item.amount };
    const from = end;
    running.add(item.amount ?? 0);
    end = running.total().round(SUM_PLACES);
    return { from, to: item.amount === null ? null : end };
  });
  const ticks = axisTicks([
    ...(series ?? []).flatMap((line) => line.items.flatMap(({ amount }) => amount ?? [])),
    ...(series ? [] : bars).flatMap(({ from, to }) => (to === null ? [] : [from, to])),
    ...items.flatMap(({ band }) => (band ? [band.low, band.high] : [])),
  ]);
  const low = ticks[0] as number;
  const high = ticks.at(-1) as number;
  const top = (value: number) => ((high - value) / (high - low)) * 100;
  const left = (index: number) => ((index + 0.5) / items.length) * 100;
  // A missing value interrupts the line instead of drawing a zero.
  const strokes = (list: readonly Item[]) => {
    const lines: string[][] = [[]];
    list.forEach((item, index) => {
      if (item.amount === null) lines.push([]);
      else lines.at(-1)?.push(`${left(index)},${top(item.amount)}`);
    });
    return lines.filter((points) => points.length > 1);
  };
  const drawn = series ?? [{ key: "", label: "", items }];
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
                      fill={colorAt(0)}
                      opacity="0.12"
                    />
                  ))}
                {drawn.map((line, color) =>
                  strokes(line.items).map((points) => (
                    <polyline
                      key={`${line.key} ${points[0]}`}
                      points={points.join(" ")}
                      fill="none"
                      stroke={colorAt(color)}
                      strokeWidth="2"
                      vectorEffect="non-scaling-stroke"
                    />
                  )),
                )}
              </svg>
            )}
            {drawn.map((line, color) =>
              line.items.map((item, index) => {
                const bar = type === "line" ? { from: 0, to: item.amount } : bars[index];
                if (!bar || bar.to === null) return null;
                const upper = top(Math.max(bar.from, bar.to));
                const lower = top(Math.min(bar.from, bar.to));
                // Two lines need smaller dots; an unusual one stands out.
                const size = series && !item.band?.flag ? 8 : 12;
                return (
                  <Element
                    key={`${line.key} ${item.key}`}
                    href={item.href}
                    label={item.text}
                    className="group absolute block"
                    style={
                      type === "line"
                        ? {
                            left: `calc(${left(index)}% - ${size / 2}px)`,
                            top: `calc(${top(bar.to)}% - ${size / 2}px)`,
                            width: size,
                            height: size,
                            borderRadius: size / 2,
                            backgroundColor: item.band?.flag
                              ? (item.flagged ?? BAD)
                              : colorAt(color),
                          }
                        : {
                            left: `${((index + 0.15) / items.length) * 100}%`,
                            width: `${70 / items.length}%`,
                            top: `${upper}%`,
                            height: `max(${lower - upper}%, 2px)`,
                            backgroundColor:
                              type === "column"
                                ? `var(--summary-column-color, ${colorAt(index)})`
                                : colorAt((item.amount ?? 0) < 0 ? 4 : 1),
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
                      className={`absolute bottom-full z-10 hidden whitespace-nowrap rounded border border-border bg-surface px-1 text-text group-hover:block ${type !== "line" ? "left-1/2 -translate-x-1/2" : left(index) > 50 ? "right-0" : "left-0"}`}
                    >
                      {item.text}
                    </span>
                  </Element>
                );
              }),
            )}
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
                  backgroundColor: colorAt(funnel ? index : 0),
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
  label,
}: {
  amount: number;
  target: number | null;
  text(value: number): string;
  href: string | null;
  label: string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const ratio = target ? amount / target : 0;
  const clamped = Math.min(1, Math.max(0, ratio));
  const radius = 130;
  const thickness = 34;
  const cx = 210;
  const cy = 175;
  const viewWidth = 420;
  const viewHeight = 185;
  const arc = Math.PI * radius;
  const theta = Math.PI * (1 - clamped);
  const needleLength = radius + thickness / 2;
  const tipX = cx + Math.cos(theta) * needleLength;
  const tipY = cy - Math.sin(theta) * needleLength;
  const baseHalf = 4.5;
  const perpX = Math.sin(theta) * baseHalf;
  const perpY = Math.cos(theta) * baseHalf;
  const labelRadius = radius + thickness / 2 + 12;
  const labelX = cx + Math.cos(theta) * labelRadius;
  const labelY = cy - Math.sin(theta) * labelRadius;
  const valueShift =
    clamped < 0.35
      ? "-translate-x-full -translate-y-1/2 pr-1"
      : clamped > 0.65
        ? "-translate-y-1/2 pl-1"
        : "-translate-x-1/2 -translate-y-full pb-1";
  const reachedStroke = ratio < 1 ? "var(--color-target-meter-below)" : "var(--color-chart-good)";
  const reachedLength = target ? arc * clamped : 0;
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center">
      <div className="relative flex min-h-0 w-full max-w-[340px] flex-1 items-center justify-center">
        <div className="relative aspect-[420/185] max-h-full w-full">
          <svg
            viewBox={`0 0 ${viewWidth} ${viewHeight}`}
            className="size-full overflow-visible"
            aria-hidden="true"
          >
            <path
              data-meter-part="track"
              d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
              fill="none"
              stroke="var(--color-target-meter-track)"
              strokeWidth={thickness}
              strokeLinecap="butt"
            />
            {reachedLength > 0 && (
              <path
                data-meter-part="reached"
                d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
                fill="none"
                stroke={reachedStroke}
                strokeWidth={thickness}
                strokeDasharray={`${reachedLength} ${arc}`}
                strokeLinecap="butt"
              />
            )}
            <polygon
              data-meter-part="needle"
              points={`${(cx - perpX).toFixed(1)},${(cy - perpY).toFixed(1)} ${tipX.toFixed(1)},${tipY.toFixed(1)} ${(cx + perpX).toFixed(1)},${(cy + perpY).toFixed(1)}`}
              fill="var(--color-target-meter-needle)"
            />
            <circle cx={cx} cy={cy} r="6" fill="var(--color-target-meter-needle)" />
          </svg>
          <Element
            href={href}
            label={label}
            className={`absolute whitespace-nowrap text-xs font-semibold text-text-strong ${valueShift}`}
            style={{
              left: `${(labelX / viewWidth) * 100}%`,
              top: `${(labelY / viewHeight) * 100}%`,
            }}
          >
            {text(amount)}
          </Element>
        </div>
      </div>
      {target ? (
        <div className="w-full max-w-[340px] space-y-1 pt-1">
          <div className="flex items-center justify-between px-[8%] text-xs text-text-muted">
            <span>{formatNumber(0, format)}</span>
            <span>{t("dashboards.goal", { value: text(target) })}</span>
          </div>
          <p className="text-center text-xs text-text-muted">
            {t("modules.analytics.remaining", { count: text(Math.max(0, target - amount)) })}
          </p>
        </div>
      ) : (
        <span className="pt-1 text-center text-xs text-text-muted">{t("dashboards.noTarget")}</span>
      )}
    </div>
  );
}

/** The goal as a line across one bar. */
function TargetBar({
  amount,
  target,
  text,
  axis,
  href,
  label,
}: {
  amount: number;
  target: number;
  text(value: number): string;
  /** What the axis measures. */
  axis: string;
  href: string | null;
  label: string;
}) {
  const t = useUiTranslations();
  const ticks = axisTicks([0, amount, target]);
  const low = ticks[0] as number;
  const span = (ticks.at(-1) as number) - low || 1;
  const at = (value: number) => ((value - low) / span) * 100;
  const barWidth = (Math.abs(amount) / span) * 100;
  const targetAt = at(target);
  return (
    <div className="flex h-full flex-col justify-center gap-1.5 text-xs">
      <div className="flex items-center">
        <span className="w-28 shrink-0 pr-2 text-right text-text-muted">
          {t("dashboards.wholeOrganization")}
        </span>
        <div className="relative flex h-[calc(var(--size-target-bar-height)+8px)] min-w-0 flex-1 items-center">
          <Element
            href={href}
            label={label}
            className={`absolute top-1 flex h-(--size-target-bar-height) items-center whitespace-nowrap px-2 font-semibold text-text-strong ${barWidth >= 10 ? "justify-center" : "justify-start"}`}
            style={{
              left: `${at(Math.min(0, amount))}%`,
              width: `max(${barWidth}%, 2px)`,
              backgroundColor: "var(--color-target-bar-fill)",
            }}
          >
            <span>{text(amount)}</span>
          </Element>
          <span
            aria-hidden
            data-target-line
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-text-strong"
            style={{ left: `calc(${targetAt}% - 1px)` }}
          />
          <span
            className="pointer-events-none absolute top-0 whitespace-nowrap text-xs font-semibold text-text-strong"
            style={
              targetAt > 65
                ? { right: `calc(${100 - targetAt}% + 6px)` }
                : { left: `calc(${targetAt}% + 6px)` }
            }
          >
            {t("dashboards.goal", { value: text(target) })}
          </span>
        </div>
      </div>
      <div className="relative ml-28 h-4 text-text-muted" aria-hidden>
        {ticks.map((tick, index) => (
          <span
            key={tick}
            className="absolute whitespace-nowrap"
            style={{
              left: `${at(tick)}%`,
              transform: `translateX(-${index === 0 ? 0 : index === ticks.length - 1 ? 100 : 50}%)`,
            }}
          >
            {text(tick)}
          </span>
        ))}
      </div>
      <p className="ml-28 text-center text-text-muted">{axis}</p>
      <p className="flex items-center justify-end gap-1.5 text-text-muted">
        <span
          aria-hidden
          data-legend-swatch
          className="inline-block size-2.5 rounded-[1px]"
          style={{ backgroundColor: "var(--color-target-bar-fill)" }}
        />
        {t("dashboards.achieved")}
      </p>
    </div>
  );
}

function MonitorTable({
  result,
  link,
}: {
  result: Extract<ComponentResult, { state: "monitor" }>;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result);
  const display = useMetadataDisplayAdapter();
  const month = (key: string) => periodName(key, result.unit ?? "month", t, display, format);
  const fourRows = result.lines.length === 4;
  return (
    <div className="-mx-4 h-full overflow-auto">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-(--color-card-table-separator)">
            <td className="px-4 py-2" />
            {result.months.map((key) => (
              <th
                key={key}
                scope="col"
                className="border-l border-(--color-card-table-separator) px-3 py-2 text-center font-semibold text-text"
              >
                {month(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.lines.map((line, row) => {
            const title = componentTitle(line.title, t);
            return (
              <tr
                key={line.title}
                className={`border-b border-(--color-card-table-separator) last:border-b-0 even:bg-(--color-card-table-stripe) ${fourRows ? "h-(--size-card-comparison-row-height)" : ""}`}
              >
                <th
                  scope="row"
                  className="px-4 py-2 text-left align-middle font-normal text-text-muted"
                >
                  {title}
                </th>
                {line.hidden && (
                  <td
                    colSpan={result.months.length}
                    className="border-l border-(--color-card-table-separator) px-3 py-2 text-center align-middle text-text-muted"
                  >
                    {t("dashboards.unavailable.line")}
                  </td>
                )}
                {(line.hidden ? [] : line.amounts).map((amount, index) => {
                  const key = result.months[index] as string;
                  const text = presenter.amount(line.measure, amount);
                  return (
                    <td
                      key={key}
                      className="border-l border-(--color-card-table-separator) px-3 py-2 text-center align-middle text-sm font-semibold text-text"
                    >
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
function CohortTable({
  component,
  result,
  link,
}: {
  component: DashboardComponent;
  result: CohortResult;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const presenter = useComponentPresenter(result, component);
  const { against, metrics = [] } = result;
  /** The number of a place, with the second one behind it when there are two. */
  const both = (value: number | null, second: number | null | undefined, exact = false) => {
    const write = (slot: number, measure: CohortResult["measure"], number: number | null) =>
      exact ? presenter.amount(measure, number) : presenter.brief(slot, measure, number);
    const first = write(0, result.measure, value);
    return against
      ? t("dashboards.compared", { first, second: write(1, against, second ?? null) })
      : first;
  };
  /** With two numbers the colour follows the first as a part of the second. */
  const weigh = (cell: { amount: number | null; against?: number | null }) =>
    Math.max(0, against ? (cell.amount ?? 0) / (cell.against || Infinity) : (cell.amount ?? 0));
  const highest = Math.max(
    0,
    ...result.rows.flatMap((row) => row.cells.map((cell) => (cell ? weigh(cell) : 0))),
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
              <th
                key={keyOf(column.key)}
                scope="col"
                className="whitespace-nowrap px-2 py-1.5 text-right"
              >
                {presenter.column(result, column)}
              </th>
            ))}
            <th scope="col" className="py-1.5 pl-2 text-right">
              {t("dashboards.total")}
            </th>
            {metrics.map((measure, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two metrics may be alike.
              <th key={index} scope="col" className="py-1.5 pl-3 text-right">
                {presenter.measure(measure)}
              </th>
            ))}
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
                  const share = highest > 0 ? weigh(cell) / highest : 0;
                  return (
                    <td
                      key={keyOf(column.key)}
                      className="whitespace-nowrap px-2 py-1.5 text-right"
                      style={{
                        backgroundColor: `color-mix(in srgb, var(--color-chart-1) ${45 * share}%, transparent)`,
                      }}
                    >
                      <Element
                        href={
                          (cell.count > 0 && link?.({ group: row.key, breakdown: cell.key })) ||
                          null
                        }
                        label={t("dashboards.element", {
                          name: t("dashboards.cell", {
                            row: name,
                            column: presenter.column(result, column),
                          }),
                          value: both(cell.amount, cell.against, true),
                        })}
                      >
                        {both(cell.amount, cell.against)}
                      </Element>
                    </td>
                  );
                })}
                <td className="whitespace-nowrap py-1.5 pl-2 text-right font-semibold">
                  <Element
                    href={(row.count > 0 && link?.({ group: row.key })) || null}
                    label={t("dashboards.element", {
                      name,
                      value: both(row.amount, row.against, true),
                    })}
                  >
                    {both(row.amount, row.against)}
                  </Element>
                </td>
                {metrics.map((measure, index) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: two metrics may be alike.
                    key={index}
                    className="py-1.5 pl-3 text-right"
                    title={presenter.amount(measure, row.metrics?.[index] ?? null)}
                  >
                    {presenter.brief(index + 2, measure, row.metrics?.[index] ?? null)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="py-1.5">{t("dashboards.total")}</td>
            {result.columns.map((column, index) => (
              <td key={keyOf(column.key)} className="px-2 py-1.5 text-right">
                {result.totals && presenter.brief(0, result.measure, result.totals[index] ?? null)}
              </td>
            ))}
            <td className="py-1.5 pl-2 text-right">
              {presenter.brief(0, result.measure, result.amount)}
            </td>
            {metrics.length > 0 && <td colSpan={metrics.length} />}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Drawing({
  component,
  result,
  link,
  title,
  home,
}: {
  component: DashboardComponent;
  result: ReadyResult;
  link: RecordsLink | null;
  title: string;
  home: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result, component);
  const amount = (value: number | null) => presenter.amount(result.measure, value);
  /** What is written on the chart; names for assistive technology keep the exact number. */
  const brief = (value: number | null) => presenter.brief(0, result.measure, value);
  const percent = (share: number) => formatNumber(Math.round(share * 10000) / 100, format);

  if (component.type === "kpi") {
    if (home && result.amount === null) return <EmptyComponent />;
    const change = changePercent(result);
    const previous = result.previous;
    const span = PREVIOUS[String(component.period)] ?? "period";
    const relative = (value: string) =>
      t(`dashboards.${home ? "relativeHome" : "relative"}.${span}`, { value });
    return (
      <div className="flex h-full flex-col items-start">
        <div className="my-auto flex flex-wrap items-baseline gap-2">
          <Element
            href={link?.({}) ?? null}
            label={t("dashboards.element", { name: title, value: amount(result.amount) })}
            className="text-[length:var(--size-card-kpi-font)] font-semibold tracking-tight text-text"
          >
            <span title={amount(result.amount)}>{brief(result.amount)}</span>
          </Element>
          {change !== null && (
            <span
              className={`text-[length:var(--size-kpi-change-font)] font-semibold ${change < 0 ? "text-danger" : "text-success"}`}
            >
              {change < 0 ? "▼" : "▲"} {formatNumber(Math.abs(change), format)} %
            </span>
          )}
        </div>
        {previous && (
          <Element
            href={link?.({ previous: true }) ?? null}
            label={relative(amount(previous.amount))}
            className="text-[length:var(--size-kpi-relative-font)] text-text-muted"
          >
            <span title={dayRange(previous.range, t, format)}>
              {relative(brief(previous.amount))}
            </span>
          </Element>
        )}
      </div>
    );
  }
  if (component.type === "target" && component.style === "bar" && component.target)
    return (
      <TargetBar
        amount={result.amount ?? 0}
        target={component.target}
        text={brief}
        axis={presenter.measure(result.measure)}
        href={link?.({}) ?? null}
        label={t("dashboards.element", { name: title, value: amount(result.amount) })}
      />
    );
  if (component.type === "target")
    return (
      <TargetMeter
        amount={result.amount ?? 0}
        target={component.target}
        text={brief}
        href={link?.({}) ?? null}
        label={t("dashboards.element", { name: title, value: amount(result.amount) })}
      />
    );

  const { grouping } = result;
  if (!grouping) return <EmptyComponent />;
  if (result.second)
    return <PlaneView component={component} result={result} grouping={grouping} link={link} />;
  const less = component.lessIsBetter?.includes("y") ?? false;
  const itemsOf = (
    points: ReadyResult["points"],
    bands: ReadyResult["bands"],
    line?: { key: string | null; name: string },
  ) =>
    points.map((point, index): Item => {
      const label = presenter.group(grouping, point);
      const name = line ? t("dashboards.cell", { row: line.name, column: label }) : label;
      const text = t("dashboards.element", { name, value: amount(point.amount) });
      const band = bands?.[index] ?? null;
      const good = (band?.flag === "high") !== less;
      return {
        key: point.key ?? "\u0000",
        label,
        amount: point.amount,
        band,
        flagged: good ? GOOD : BAD,
        text: band?.flag
          ? t(good ? "dashboards.flagGood" : "dashboards.flagBad", {
              text: t(`dashboards.anomalyText.${band.flag}`, {
                text,
                low: amount(band.low),
                high: amount(band.high),
              }),
            })
          : text,
        href:
          link && point.count > 0
            ? link({ group: point.key, ...(line ? { breakdown: line.key } : {}) })
            : null,
      };
    });
  const items = itemsOf(result.points, result.bands);
  const { split } = result;
  const series =
    split &&
    result.series?.map(({ key, value, points, bands }): Line => {
      const name = presenter.group(split, { key, value });
      return { key: key ?? "\u0000", label: name, items: itemsOf(points, bands, { key, name }) };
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
            {items.map((item, index) => {
              const before = result.before?.[index];
              const change = before ? changeOf(item.amount, before) : null;
              return (
                <tr key={item.key} className="border-b border-border/40">
                  <td className="py-1.5">
                    {component.order === "value_desc" && `${index + 1}. `}
                    {item.label}
                  </td>
                  <td className="py-1.5 pl-2 text-right font-semibold">
                    <Element href={item.href} label={item.text}>
                      {brief(item.amount)}
                    </Element>
                    {change !== null && (
                      <span
                        className={`ml-2 text-xs ${change < 0 ? "text-danger" : "text-success"}`}
                        title={before == null ? undefined : amount(before)}
                      >
                        {change < 0 ? "▼" : "▲"}{" "}
                        {t("dashboards.percent", { value: formatNumber(Math.abs(change), format) })}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {result.rest && result.rest.amount !== null && (
              <tr className="text-text-muted">
                <td className="py-1.5">{t("dashboards.rest", { count: result.rest.groups })}</td>
                <td className="py-1.5 pl-2 text-right">{brief(result.rest.amount)}</td>
              </tr>
            )}
            <tr className="font-semibold">
              <td className="py-1.5">{t("dashboards.total")}</td>
              <td className="py-1.5 pl-2 text-right">{brief(result.amount)}</td>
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
        total={sumAmounts(slices.map((item) => item.amount ?? 0))}
        donut={component.type === "donut"}
        shareText={(item, share) =>
          t("dashboards.share", { value: brief(item.amount), percent: percent(share) })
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
                value: brief(item.amount),
                percent: percent(item.amount / first),
              })
            : brief(item.amount)
        }
      />
    );
  }
  const chart = (
    <AxisChart
      items={items}
      {...(series ? { series } : {})}
      type={
        component.type === "waterfall"
          ? "waterfall"
          : component.type === "line" || component.type === "anomaly"
            ? "line"
            : "column"
      }
      // Room is short above a column; pointing at it shows the exact value.
      tickText={(value) =>
        presenter.briefly(0, value) ??
        formatNumber(Number(value.toFixed(Math.abs(value) >= 1000 ? 0 : 2)), format)
      }
    />
  );
  return series ? (
    <div className="flex h-full min-h-0 flex-col">
      <ul className="flex max-h-9 flex-wrap gap-x-3 overflow-y-auto pb-1 text-xs" aria-hidden>
        {series.map((line, index) => (
          <li key={line.key} className="flex items-center gap-1">
            <span
              className="inline-block size-2.5 rounded-full"
              style={{ backgroundColor: colorAt(index) }}
            />
            {line.label}
          </li>
        ))}
      </ul>
      <div className="min-h-0 flex-1">{chart}</div>
    </div>
  ) : (
    chart
  );
}

const NOTHING = { id: "", state: "unavailable", reason: "failed" } as const;
/** One computed component: numbers, chart, what they cover, or why there is nothing to see. */
export function ComponentView({
  component,
  result,
  link = null,
  own,
  home = false,
}: {
  component: DashboardComponent;
  result: ComponentResult | undefined;
  /** Null while the component is only a draft. */
  link?: RecordsLink | null;
  /** What this person narrowed the component by. */
  own?: ComponentFilterValue | undefined;
  /** The home page names the time before shorter and draws a missing number as empty. */
  home?: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const texts = useComponentPresenter(result ?? NOTHING);
  if (!result) return <CardLoadingBars />;
  if (result.state === "unavailable")
    return (
      <p role="alert" className="m-auto px-3 text-center text-xs text-text-muted">
        {t(`dashboards.unavailable.${result.reason}`)}
      </p>
    );
  const title = componentTitle(component.title, t);
  const filtered = (own ? own.criteria : component.filter?.criteria) != null;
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
  const ratioName = (part: { module: string; measure: MeasureInfo } | undefined) =>
    part ? measureName(part.module, part.measure, t, display, format) : "";
  const flags = (
    result.state === "ready" ? (result.series?.map(({ bands }) => bands) ?? [result.bands]) : []
  ).flatMap((bands) => bands ?? []);
  const notes = [
    filtered ? t("dashboards.filter.note") : null,
    result.state === "ready" && result.ratio
      ? t("dashboards.ratio", {
          first: ratioName(result.ratio[0]),
          second: ratioName(result.ratio[1]),
        })
      : null,
    result.state === "cohort" && result.against
      ? t("dashboards.compared", {
          first: texts.measure(result.measure),
          second: texts.measure(result.against),
        })
      : null,
    "rest" in result && result.rest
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
    flags.length
      ? flags.some((band) => band)
        ? t("dashboards.anomalies", { count: flags.filter((band) => band?.flag).length })
        : t("dashboards.fewPeriods")
      : null,
    result.state === "ready" && result.hiddenSeries
      ? t("dashboards.seriesNote", {
          shown: result.series?.length ?? 0,
          total: (result.series?.length ?? 0) + result.hiddenSeries,
        })
      : null,
    result.state === "cohort" && result.unplaced
      ? t("dashboards.unplaced", { count: result.unplaced })
      : null,
    result.state === "stage" && result.summary.incomplete
      ? t("dashboards.stages.incomplete", { count: result.summary.incomplete })
      : null,
    result.state === "ready" && result.before && result.previous
      ? t(`dashboards.comparedWith.${PREVIOUS[String(component.period)] ?? "period"}`)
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
          <MonitorTable result={result} link={link} />
        ) : result.state === "cohort" && component.type === "heatmap" ? (
          <HeatMap component={component} result={result} link={link} />
        ) : result.state === "cohort" && component.type !== "cohort" ? (
          <StackedBars component={component} result={result} link={link} />
        ) : result.state === "cohort" ? (
          <CohortTable component={component} result={result} link={link} />
        ) : result.state === "conversion" ? (
          <ConversionView component={component} result={result} link={link} />
        ) : result.state === "comparator" ? (
          <ComparatorView component={component} result={result} link={link} />
        ) : result.state === "stage" ? (
          <StageView component={component} result={result} link={link} />
        ) : (
          <Drawing component={component} result={result} link={link} title={title} home={home} />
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
