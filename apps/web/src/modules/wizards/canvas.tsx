"use client";

import { screenFields, type WizardDefinition } from "@crm/core/wizards/model";
import { type KeyboardEvent, type PointerEvent, useId, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { buttonStyle, canvasSize, GRID, linkOf, NODE, screenAt, snap, withScreen } from "./draft";

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * The wizard as a drawing: screens are boxes, and a line runs from a screen to the one it leads
 * to. Every box is a button: arrow keys move it, Enter opens it and Delete removes it.
 */
export function Canvas({
  definition,
  selected,
  onSelect,
  onOpen,
  onChange,
  onAdd,
  onConnect,
  onRemove,
}: {
  definition: WizardDefinition;
  selected: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onChange: (definition: WizardDefinition) => void;
  /** A new screen; `from` leads to it. */
  onAdd: (at: { x: number; y: number }, from?: string) => void;
  onConnect: (from: string, to: string) => void;
  onRemove: (id: string) => void;
}) {
  const t = useUiTranslations();
  const hint = useId();
  const arrow = useId();
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [line, setLine] = useState<{ from: string; x: number; y: number } | null>(null);
  const { screens } = definition;
  const size = canvasSize(definition);

  const at = (event: { clientX: number; clientY: number }) => {
    const box = surface.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const place = (id: string, x: number, y: number) => {
    const screen = screens.find((other) => other.id === id);
    if (screen) onChange(withScreen(definition, { ...screen, x: snap(x), y: snap(y) }));
  };
  const start = line && screens.find(({ id }) => id === line.from);
  return (
    <section
      aria-label={t("wizards.canvas")}
      aria-describedby={hint}
      className="min-h-[600px] min-w-0 grow overflow-auto rounded-md border border-border"
    >
      <p id={hint} className="border-b border-border px-3 py-2 text-sm text-text-muted">
        {t("wizards.canvasHint")}
      </p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut of Add Screen */}
      <div
        ref={surface}
        data-canvas
        className="relative bg-surface"
        style={{
          ...size,
          backgroundImage: "radial-gradient(var(--color-flow-dot) 1px, transparent 1px)",
          backgroundSize: `${GRID}px ${GRID}px`,
        }}
        onDoubleClick={(event) => {
          const point = at(event);
          if (!screenAt(definition, point))
            onAdd({ x: point.x - NODE.width / 2, y: point.y - NODE.height / 2 });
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
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M0 0 10 5 0 10z" fill="var(--color-flow-line)" />
            </marker>
          </defs>
          {screens.map((screen) => {
            const target = screens.find(({ id }) => id === linkOf(definition, screen));
            if (!target) return null;
            const from = { x: screen.x + NODE.width / 2, y: screen.y + NODE.height };
            const right = target.x >= screen.x + NODE.width;
            const begin = right
              ? { x: screen.x + NODE.width, y: screen.y + NODE.height / 2 }
              : from;
            const end = right
              ? { x: target.x, y: target.y + NODE.height / 2 }
              : {
                  x: target.x + NODE.width / 2,
                  y: target.y > screen.y ? target.y : target.y + NODE.height,
                };
            return (
              <line
                key={screen.id}
                x1={begin.x}
                y1={begin.y}
                x2={end.x}
                y2={end.y}
                stroke="var(--color-flow-line)"
                strokeWidth={selected === screen.id ? 2.5 : 1.25}
                markerEnd={`url(#${arrow})`}
              />
            );
          })}
          {line && start && (
            <line
              x1={start.x + NODE.width / 2}
              y1={start.y + NODE.height}
              x2={line.x}
              y2={line.y}
              stroke="var(--color-flow-line-picked)"
              strokeWidth={2}
            />
          )}
        </svg>
        {screens.map((screen) => {
          const { id, name, x, y, buttons } = screen;
          return (
            <div key={id} className="absolute" style={{ left: x, top: y }}>
              <button
                type="button"
                aria-label={t("wizards.screenNamed", { name })}
                aria-pressed={selected === id}
                className={`flex touch-none flex-col gap-1 overflow-hidden rounded-md border bg-surface px-3 py-2 text-left text-text shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  selected === id ? "border-primary ring-1 ring-primary" : "border-border"
                }`}
                style={{ width: NODE.width, height: NODE.height }}
                onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
                  if (event.button !== 0) return;
                  const point = at(event);
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  drag.current = { id, dx: x - point.x, dy: y - point.y };
                }}
                onPointerMove={(event) => {
                  const moving = drag.current;
                  if (!moving) return;
                  const point = at(event);
                  const next = { x: snap(point.x + moving.dx), y: snap(point.y + moving.dy) };
                  if (next.x !== x || next.y !== y) place(id, next.x, next.y);
                }}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
                onClick={() => onSelect(id)}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onOpen(id);
                }}
                onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                  const step = ARROWS[event.key];
                  if (step) {
                    event.preventDefault();
                    const length = event.shiftKey ? GRID * 5 : GRID;
                    place(id, x + step[0] * length, y + step[1] * length);
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    onOpen(id);
                  } else if (event.key === "Delete" || event.key === "Backspace") {
                    event.preventDefault();
                    onRemove(id);
                  }
                }}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="grow truncate font-semibold text-sm">{name}</span>
                  {definition.home === id && (
                    <span className="shrink-0 rounded-full border border-primary px-2 text-primary text-xs">
                      {t("wizards.home")}
                    </span>
                  )}
                </span>
                <span className="text-sm text-text-muted">
                  {t("wizards.fieldCount", { count: screenFields(screen).length })}
                </span>
                <span className="flex w-full gap-1 overflow-hidden">
                  {buttons.map((button) => (
                    <span
                      key={button.id}
                      className="max-w-24 truncate px-2 text-xs"
                      style={buttonStyle(button)}
                    >
                      {button.name}
                    </span>
                  ))}
                </span>
              </button>
              {/* Pointer shortcut; "Leads to" beside the canvas does the same. */}
              <span
                aria-hidden="true"
                data-connect={id}
                title={t("wizards.connectHint")}
                className="absolute -bottom-2 left-1/2 size-4 -translate-x-1/2 cursor-crosshair touch-none rounded-full border-2 border-primary bg-surface"
                onDoubleClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  setLine({ from: id, ...at(event) });
                }}
                onPointerMove={(event) => {
                  if (line) setLine({ from: id, ...at(event) });
                }}
                onPointerCancel={() => setLine(null)}
                onPointerUp={(event) => {
                  if (!line) return;
                  setLine(null);
                  const point = at(event);
                  const target = screenAt(definition, point);
                  if (target) {
                    if (target.id !== id) onConnect(id, target.id);
                  } else if (point.y > y + NODE.height + GRID || point.x > x + NODE.width + GRID)
                    onAdd({ x: point.x - NODE.width / 2, y: point.y }, id);
                }}
              />
            </div>
          );
        })}
        {screens.length === 0 && (
          <p className="pointer-events-none absolute inset-x-0 top-24 text-center text-md text-text-muted">
            {t("wizards.canvasEmpty")}
          </p>
        )}
      </div>
    </section>
  );
}
