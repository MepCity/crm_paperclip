"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { useEffect, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import {
  colorAt,
  Element,
  EmptyComponent,
  type RecordsLink,
  useComponentPresenter,
} from "./chart-parts";
import {
  axisTicks,
  equalBorders,
  LABEL_HEIGHT,
  placeLabels,
  ZONES,
  zoneOf,
  zoneSpan,
} from "./plane";
import type { ReadyResult } from "./port";

const CHARACTER = 6.6;
const WIDEST = 140;
const SMALL = 5;
const LARGE = 18;
const HALO = Array.from({ length: 4 }, () => "0 0 2px var(--color-surface)").join(",");

/** The drawn size in pixels; a usual one until it is known. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 480, height: 240 });
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width && height)
        setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Every group as a point between two measures, over four fields or four nested zones. */
export function PlaneView({
  component,
  result,
  grouping,
  link,
}: {
  component: DashboardComponent;
  result: ReadyResult;
  grouping: NonNullable<ReadyResult["grouping"]>;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useComponentPresenter(result, component);
  const [area, size] = useSize();
  const { measure, second, size: sizes } = result;
  const zone = component.type === "zone";
  const less = component.lessIsBetter ?? [];
  if (!second) return null;
  const known = result.points.flatMap((point, index) => {
    const x = second.amounts[index] ?? null;
    const weight = sizes?.amounts[index] ?? null;
    return x === null || point.amount === null ? [] : [{ point, x, y: point.amount, weight }];
  });
  if (!known.length) return <EmptyComponent />;
  const xTicks = axisTicks([...known.map(({ x }) => x), ...(component.borders?.x ?? [])]);
  const yTicks = axisTicks([...known.map(({ y }) => y), ...(component.borders?.y ?? [])]);
  const parts = zone ? ZONES : 2;
  const borders = component.borders ?? {
    x: equalBorders(xTicks, parts),
    y: equalBorders(yTicks, parts),
  };
  const place = (ticks: readonly number[], value: number) => {
    const low = ticks[0] as number;
    return ((value - low) / ((ticks.at(-1) as number) - low)) * 100;
  };
  const left = (value: number) => place(xTicks, value);
  const top = (value: number) => 100 - place(yTicks, value);
  const heaviest = Math.max(0, ...known.map(({ weight }) => weight ?? 0));
  const points = known.map((item) => {
    const name = presenter.group(grouping, item.point);
    const r = !sizes
      ? 6
      : SMALL +
        (LARGE - SMALL) * Math.sqrt(heaviest > 0 ? Math.max(0, item.weight ?? 0) / heaviest : 0);
    return {
      ...item,
      name,
      r,
      width: Math.min(WIDEST, Math.ceil(name.length * CHARACTER) + 4),
      left: (left(item.x) / 100) * size.width,
      top: (top(item.y) / 100) * size.height,
    };
  });
  const labels = placeLabels(
    points.map((point) => ({ x: point.left, y: point.top, r: point.r, width: point.width })),
    size,
  );
  const missing = labels.filter((label) => !label).length;
  const tick = (slot: number, value: number) =>
    presenter.briefly(slot, value) ?? formatNumber(value, format);
  const lines = [
    ...borders.x.map((value) => ({ axis: "x" as const, value, measure: second.measure })),
    ...borders.y.map((value) => ({ axis: "y" as const, value, measure })),
  ];
  return (
    <div className="flex h-full min-h-0 flex-col text-xs text-text-muted">
      <div className="flex flex-wrap justify-between gap-x-4 pb-1">
        <span className="truncate" title={presenter.measure(measure)}>
          ↑ {presenter.measure(measure)}
        </span>
        {zone && (
          <span className="flex gap-2">
            {Array.from({ length: ZONES }, (_, index) => index + 1).map((number) => (
              <span key={number} className="flex items-center gap-1">
                <span
                  aria-hidden
                  className="inline-block size-2.5 border border-border"
                  style={{ backgroundColor: shade(number) }}
                />
                {t(number === 1 ? "dashboards.zoneBest" : "dashboards.zone", { count: number })}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="flex min-h-0 flex-1 gap-2">
        <div className="relative mb-5 w-16 shrink-0" aria-hidden>
          {yTicks.map((value) => (
            <span
              key={value}
              className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
              style={{ top: `${top(value)}%` }}
            >
              {tick(0, value)}
            </span>
          ))}
        </div>
        <div className="relative mr-4 min-w-0 flex-1">
          <div
            ref={area}
            className="absolute inset-x-0 top-0 bottom-5 border-b border-l border-text-muted"
          >
            {zone &&
              Array.from({ length: ZONES }, (_, index) => ZONES - index).map((number) => {
                const x = zoneSpan(number, borders.x, less.includes("x"));
                const y = zoneSpan(number, borders.y, less.includes("y"));
                return (
                  <span
                    key={number}
                    aria-hidden
                    data-zone={number}
                    className="absolute"
                    style={{
                      left: `${x.from === null ? 0 : left(x.from)}%`,
                      right: `${x.to === null ? 0 : 100 - left(x.to)}%`,
                      top: `${y.to === null ? 0 : top(y.to)}%`,
                      bottom: `${y.from === null ? 0 : 100 - top(y.from)}%`,
                      backgroundColor: shade(number),
                    }}
                  />
                );
              })}
            {lines.map(({ axis, value, measure: shown }) => {
              const text = t("dashboards.border", { value: presenter.amount(shown, value) });
              return (
                <span
                  key={`${axis}${value}`}
                  role="img"
                  aria-label={text}
                  title={text}
                  className={
                    axis === "x"
                      ? `absolute inset-y-0 border-l border-text-muted ${zone ? "border-dotted opacity-40" : "border-dashed"}`
                      : `absolute inset-x-0 border-t border-text-muted ${zone ? "border-dotted opacity-40" : "border-dashed"}`
                  }
                  style={axis === "x" ? { left: `${left(value)}%` } : { top: `${top(value)}%` }}
                />
              );
            })}
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
              {points.map((point, index) => {
                const label = labels[index];
                return label?.leader ? (
                  <line
                    key={point.point.key ?? "\u0000"}
                    x1={point.left}
                    y1={point.top}
                    x2={Math.min(Math.max(point.left, label.x), label.x + point.width)}
                    y2={label.y > point.top ? label.y : label.y + LABEL_HEIGHT}
                    stroke="currentColor"
                    strokeWidth="0.75"
                  />
                ) : null;
              })}
            </svg>
            {points.map((item, index) => {
              const { point, x, y, r, name } = item;
              const pair = t("dashboards.pair", {
                name,
                first: `${presenter.measure(measure)} ${presenter.amount(measure, y)}`,
                second: `${presenter.measure(second.measure)} ${presenter.amount(second.measure, x)}`,
              });
              const sized = sizes
                ? t("dashboards.sized", {
                    text: pair,
                    size: `${presenter.measure(sizes.measure)} ${presenter.amount(sizes.measure, item.weight)}`,
                  })
                : pair;
              const own = zoneOf({ x, y }, borders, less);
              const text = zone ? t("dashboards.zoneOf", { text: sized, zone: own }) : sized;
              const label = labels[index];
              const quarter =
                (y >= (borders.y[0] as number) ? 0 : 2) + (x >= (borders.x[0] as number) ? 0 : 1);
              return (
                <Element
                  key={point.key ?? "\u0000"}
                  href={link?.({ group: point.key }) ?? null}
                  label={text}
                  className="group absolute block border border-surface hover:z-10"
                  style={{
                    left: item.left - r,
                    top: item.top - r,
                    width: 2 * r,
                    height: 2 * r,
                    // A link has corners of its own.
                    borderRadius: r,
                    backgroundColor: zone ? "var(--color-chart-low)" : colorAt(quarter),
                    ...(sizes ? { opacity: 0.8 } : {}),
                  }}
                >
                  {label && (
                    <span
                      aria-hidden
                      className="absolute truncate whitespace-nowrap text-text"
                      style={{
                        // From the inner edge of the border around the dot.
                        left: label.x - item.left + r - 1,
                        top: label.y - item.top + r - 1,
                        width: item.width,
                        height: LABEL_HEIGHT,
                        lineHeight: `${LABEL_HEIGHT}px`,
                        // Lines of other names may pass behind it.
                        textShadow: HALO,
                        // The name begins at the side of its dot.
                        textAlign:
                          label.x > item.left
                            ? "left"
                            : label.x + item.width < item.left
                              ? "right"
                              : "center",
                      }}
                    >
                      {name}
                    </span>
                  )}
                  <span
                    aria-hidden
                    className={`absolute z-20 hidden w-max max-w-72 rounded border border-border bg-surface px-1 text-text group-hover:block ${left(x) > 50 ? "right-0" : "left-0"} ${top(y) > 50 ? "bottom-full" : "top-full"}`}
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
                {tick(1, value)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="flex justify-between gap-4 pt-1">
        <span>{missing > 0 && t("dashboards.hiddenNames", { count: missing })}</span>
        <span className="truncate" title={presenter.measure(second.measure)}>
          {presenter.measure(second.measure)} →
        </span>
      </div>
    </div>
  );
}
/** The best zone is the darkest one. */
const shade = (zone: number) =>
  `color-mix(in srgb, var(--color-chart-zone) ${[0, 95, 65, 38, 15][zone] ?? 0}%, transparent)`;
