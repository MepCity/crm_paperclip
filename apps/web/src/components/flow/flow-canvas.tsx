"use client";

import {
  type ComponentType,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { GRID, snap } from "@/modules/blueprints/draft";
import { type FlowNode, flowSize, NODE, nodeHeight } from "./layout";

export interface DrawnNode extends FlowNode {
  /** What the box is called on it, and in full for a screen reader. */
  name: string;
  label: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: "true" }>;
  /** A border colour class of its top edge. */
  stripe: string;
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * A process as a drawing: every step is a box with one row for each line that leaves it. A box is
 * a button: arrow keys move it, Delete removes it and Enter opens it in the panel beside it.
 */
export function FlowCanvas({
  nodes,
  start: startId,
  selected,
  texts,
  onSelect,
  onMove,
  onConnect,
  onRemove,
}: {
  nodes: readonly DrawnNode[];
  /** The box marked as the first one. */
  start?: string | null;
  selected: string | null;
  texts: {
    canvas: string;
    hint: string;
    empty: string;
    start: string;
    /** On a row whose line leads nowhere; empty shows nothing. */
    ends: string;
    connect: string;
  };
  onSelect: (id: string) => void;
  onMove?: (id: string, place: { x: number; y: number }) => void;
  /** Without it, lines only show what is set elsewhere. */
  onConnect?: (from: string, outlet: string, to: string) => void;
  onRemove?: (id: string) => void;
}) {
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
  const size = flowSize(nodes);
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const at = (event: { clientX: number; clientY: number }) => {
    const box = surface.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const move = (element: DrawnNode, x: number, y: number) => {
    const next = { x: snap(x), y: snap(y) };
    if (next.x !== element.x || next.y !== element.y) onMove?.(element.id, next);
  };
  const outletAt = (element: DrawnNode, index: number) => ({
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
      aria-label={texts.canvas}
      aria-describedby={hint}
      className="min-h-[640px] min-w-0 grow overflow-auto rounded-md border border-border"
    >
      <p
        id={hint}
        className="sticky left-0 border-b border-border px-3 py-2 text-sm text-text-muted"
      >
        {texts.hint}
      </p>
      <div
        ref={surface}
        className="relative bg-surface"
        style={{
          ...size,
          backgroundImage: "radial-gradient(var(--color-flow-dot) 1px, transparent 1px)",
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
              <path d="M0 0 10 5 0 10z" fill="var(--color-flow-line)" />
            </marker>
          </defs>
          {nodes.flatMap((element) =>
            element.outlets.flatMap((outlet, index) =>
              outlet.to.flatMap((target) => {
                const to = byId.get(target);
                return to
                  ? [
                      <path
                        key={`${element.id}:${outlet.id}:${target}`}
                        d={curve(outletAt(element, index), { x: to.x, y: to.y + NODE.head / 2 })}
                        fill="none"
                        stroke="var(--color-flow-line)"
                        strokeWidth={selected === element.id ? 2.5 : 1.25}
                        strokeDasharray={outlet.dashed ? "5 4" : undefined}
                        markerEnd={`url(#${arrow})`}
                      />,
                    ]
                  : [];
              }),
            ),
          )}
          {line && start && (
            <path
              d={curve(
                outletAt(
                  start,
                  start.outlets.findIndex(({ id }) => id === line.outlet),
                ),
                line,
              )}
              fill="none"
              stroke="var(--color-flow-line-picked)"
              strokeWidth={2}
            />
          )}
        </svg>
        {nodes.map((element) => {
          const Icon = element.icon;
          return (
            <div
              key={element.id}
              className={`absolute rounded-md border border-t-4 bg-surface shadow-sm ${element.stripe} ${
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
              {startId === element.id && (
                <span className="absolute -top-7 left-0 rounded-full bg-primary px-2 text-xs text-primary-text">
                  {texts.start}
                </span>
              )}
              <button
                type="button"
                aria-label={element.label}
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
                    onRemove?.(element.id);
                  }
                }}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{element.name}</span>
              </button>
              {element.outlets.map((outlet) => (
                <div
                  key={outlet.id}
                  className="relative flex items-center border-t border-border px-3 text-xs text-text-muted"
                  style={{ height: NODE.row }}
                >
                  <span className="truncate">{outlet.label}</span>
                  {!outlet.to.length && texts.ends && (
                    <span className="ml-auto shrink-0 pl-2 pr-2">{texts.ends}</span>
                  )}
                  {onConnect && (
                    // Pointer shortcut; the panel joins steps without it.
                    <span
                      aria-hidden="true"
                      data-connect={`${element.id}:${outlet.id}`}
                      title={texts.connect}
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
                        const target = nodes.find(
                          (other) =>
                            point.x >= other.x &&
                            point.x <= other.x + NODE.width &&
                            point.y >= other.y &&
                            point.y <= other.y + nodeHeight(other),
                        );
                        if (target) onConnect?.(element.id, outlet.id, target.id);
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          );
        })}
        {nodes.length === 0 && (
          <p className="absolute inset-x-0 top-24 text-center text-md text-text-muted">
            {texts.empty}
          </p>
        )}
      </div>
    </section>
  );
}
