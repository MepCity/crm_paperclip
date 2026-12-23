"use client";

import {
  type KioskDefinition,
  type KioskElement,
  type Outlet,
  outletsOf,
} from "@crm/core/kiosks/model";
import { GitBranch, Monitor, Repeat, Zap } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { GRID, snap } from "@/modules/blueprints/draft";
import { canvasSize, NODE, nodeHeight, replaceElement } from "./draft";

const ICONS = { screen: Monitor, decision: GitBranch, action: Zap, loop: Repeat } as const;
const STRIPES = {
  screen: "border-t-sky-500",
  decision: "border-t-amber-500",
  action: "border-t-emerald-600",
  loop: "border-t-violet-500",
} as const;
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** What a line is called: a button, a branch, or the kind of the line. */
export function useOutletLabel() {
  const t = useUiTranslations();
  return (element: KioskElement, { id }: Outlet): string => {
    if (element.kind === "screen")
      return element.buttons.find((button) => button.id === id)?.label || t("kiosks.unnamed");
    if (element.kind === "decision" && id !== "otherwise")
      return element.branches.find((branch) => branch.id === id)?.label || t("kiosks.unnamed");
    if (element.kind === "loop") return t(id === "body" ? "kiosks.line.body" : "kiosks.line.after");
    return t(
      id === "otherwise"
        ? "kiosks.line.otherwise"
        : id === "failure"
          ? "kiosks.line.failure"
          : "kiosks.line.next",
    );
  };
}

/**
 * The kiosk as a drawing: every element is a box with one row for each line that leaves it. A
 * box is a button: arrow keys move it, Delete removes it and Enter opens it in the panel.
 */
export function KioskCanvas({
  definition,
  selected,
  onSelect,
  onChange,
  onConnect,
  onRemove,
}: {
  definition: KioskDefinition;
  selected: string | null;
  onSelect: (id: string) => void;
  onChange: (definition: KioskDefinition) => void;
  onConnect: (from: string, outlet: string, to: string) => void;
  onRemove: (id: string) => void;
}) {
  const t = useUiTranslations();
  const outletLabel = useOutletLabel();
  const hint = useId();
  const arrow = useId();
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [line, setLine] = useState<{ from: string; outlet: string; x: number; y: number } | null>(
    null,
  );
  // A new element can lie outside the visible part of the drawing.
  useEffect(() => {
    const box = selected && surface.current?.querySelector('[aria-pressed="true"]')?.parentElement;
    const view = surface.current?.parentElement;
    if (!box || !view) return;
    const right = box.offsetLeft + box.offsetWidth + NODE.row;
    if (right > view.scrollLeft + view.clientWidth) view.scrollLeft = right - view.clientWidth;
    else if (box.offsetLeft < view.scrollLeft) view.scrollLeft = box.offsetLeft - NODE.row;
  }, [selected]);
  const size = canvasSize(definition);
  const byId = new Map(definition.elements.map((element) => [element.id, element]));

  const at = (event: { clientX: number; clientY: number }) => {
    const box = surface.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const move = (element: KioskElement, x: number, y: number) => {
    const next = { x: snap(x), y: snap(y) };
    if (next.x !== element.x || next.y !== element.y)
      onChange(replaceElement(definition, { ...element, ...next }));
  };
  const outletAt = (element: KioskElement, index: number) => ({
    x: element.x + NODE.width,
    y: element.y + NODE.head + (index + 0.5) * NODE.row,
  });
  /** A curve from a row's right edge to the head of another box; backwards it runs below. */
  const curve = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    if (to.x <= from.x) {
      const low = Math.max(from.y, to.y) + NODE.row * 4;
      const [right, left] = [from.x + 40, to.x - 40];
      return `M${from.x} ${from.y} C${right} ${from.y} ${right} ${low} ${from.x - 20} ${low} L${to.x + 20} ${low} C${left} ${low} ${left} ${to.y} ${to.x} ${to.y}`;
    }
    const bend = Math.max(40, Math.abs(to.x - from.x) / 2);
    return `M${from.x} ${from.y} C${from.x + bend} ${from.y} ${to.x - bend} ${to.y} ${to.x} ${to.y}`;
  };
  const start = line && byId.get(line.from);

  return (
    <section
      aria-label={t("kiosks.canvas")}
      aria-describedby={hint}
      className="min-h-[640px] min-w-0 grow overflow-auto rounded-md border border-border"
    >
      <p
        id={hint}
        className="sticky left-0 border-b border-border px-3 py-2 text-sm text-text-muted"
      >
        {t("kiosks.canvasHint")}
      </p>
      <div
        ref={surface}
        className="relative bg-surface"
        style={{
          ...size,
          backgroundImage: "radial-gradient(#c5ccd9 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
      >
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          width={size.width}
          height={size.height}
        >
          <defs>
            <marker
              id={arrow}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerUnits="userSpaceOnUse"
              markerWidth="9"
              markerHeight="9"
              orient="auto"
            >
              <path d="M0 0 10 5 0 10z" fill="#566072" />
            </marker>
          </defs>
          {definition.elements.flatMap((element) =>
            outletsOf(element).flatMap((outlet, index) => {
              const to = outlet.to ? byId.get(outlet.to) : undefined;
              return to
                ? [
                    <path
                      key={`${element.id}:${outlet.id}`}
                      d={curve(outletAt(element, index), { x: to.x, y: to.y + NODE.head / 2 })}
                      fill="none"
                      stroke="#566072"
                      strokeWidth={selected === element.id ? 2.5 : 1.25}
                      strokeDasharray={outlet.id === "failure" ? "5 4" : undefined}
                      markerEnd={`url(#${arrow})`}
                    />,
                  ]
                : [];
            }),
          )}
          {line && start && (
            <path
              d={curve(
                outletAt(
                  start,
                  outletsOf(start).findIndex(({ id }) => id === line.outlet),
                ),
                line,
              )}
              fill="none"
              stroke="#2c66dd"
              strokeWidth={2}
            />
          )}
        </svg>
        {definition.elements.map((element) => {
          const Icon = ICONS[element.kind];
          const name = element.name || t("kiosks.unnamed");
          return (
            <div
              key={element.id}
              className={`absolute rounded-md border border-t-4 bg-surface shadow-sm ${STRIPES[element.kind]} ${
                selected === element.id
                  ? "border-x-primary border-b-primary ring-1 ring-primary"
                  : "border-x-border border-b-border"
              }`}
              style={{
                left: element.x,
                top: element.y,
                width: NODE.width,
                height: nodeHeight(element),
              }}
            >
              {definition.start === element.id && (
                <span className="absolute -top-7 left-0 rounded-full bg-primary px-2 text-xs text-white">
                  {t("kiosks.start")}
                </span>
              )}
              <button
                type="button"
                aria-label={t(`kiosks.named.${element.kind}`, { name })}
                aria-pressed={selected === element.id}
                className="flex w-full cursor-move touch-none items-center gap-2 px-3 text-left text-sm font-semibold text-text outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                style={{ height: NODE.head - 4 }}
                onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
                  if (event.button !== 0) return;
                  const point = at(event);
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  drag.current = {
                    id: element.id,
                    dx: element.x - point.x,
                    dy: element.y - point.y,
                  };
                }}
                onPointerMove={(event) => {
                  const moving = drag.current;
                  if (!moving) return;
                  const point = at(event);
                  move(element, point.x + moving.dx, point.y + moving.dy);
                }}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
                onClick={() => onSelect(element.id)}
                onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                  const step = ARROWS[event.key];
                  if (step) {
                    event.preventDefault();
                    const length = event.shiftKey ? GRID * 5 : GRID;
                    move(element, element.x + step[0] * length, element.y + step[1] * length);
                  } else if (event.key === "Delete" || event.key === "Backspace") {
                    event.preventDefault();
                    onRemove(element.id);
                  }
                }}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{name}</span>
              </button>
              {outletsOf(element).map((outlet) => (
                <div
                  key={outlet.id}
                  className="relative flex items-center border-t border-border px-3 text-xs text-text-muted"
                  style={{ height: NODE.row }}
                >
                  <span className="truncate">{outletLabel(element, outlet)}</span>
                  {!outlet.to && (
                    <span className="ml-auto shrink-0 pl-2 pr-2">{t("kiosks.ends")}</span>
                  )}
                  {/* Pointer shortcut; the panel joins elements without it. */}
                  <span
                    aria-hidden="true"
                    data-connect={`${element.id}:${outlet.id}`}
                    title={t("kiosks.connectHint")}
                    className="absolute -right-2 top-1/2 size-3.5 -translate-y-1/2 cursor-crosshair touch-none rounded-full border-2 border-primary bg-surface"
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      event.currentTarget.setPointerCapture?.(event.pointerId);
                      setLine({ from: element.id, outlet: outlet.id, ...at(event) });
                    }}
                    onPointerMove={(event) => {
                      if (line) setLine({ ...line, ...at(event) });
                    }}
                    onPointerCancel={() => setLine(null)}
                    onPointerUp={(event) => {
                      if (!line) return;
                      setLine(null);
                      const point = at(event);
                      const target = definition.elements.find(
                        (other) =>
                          point.x >= other.x &&
                          point.x <= other.x + NODE.width &&
                          point.y >= other.y &&
                          point.y <= other.y + nodeHeight(other),
                      );
                      if (target) onConnect(element.id, outlet.id, target.id);
                    }}
                  />
                </div>
              ))}
            </div>
          );
        })}
        {definition.elements.length === 0 && (
          <p className="absolute inset-x-0 top-24 text-center text-md text-text-muted">
            {t("kiosks.canvasEmpty")}
          </p>
        )}
      </div>
    </section>
  );
}
