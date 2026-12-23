"use client";

import type { TransitionColor } from "@crm/core/blueprints/model";
import { type KeyboardEvent, type PointerEvent, useId, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { canvasSize, edgesOf, GRID, NODE, type ProcessDraft, snap } from "./draft";

export type Selection = { kind: "state" | "transition"; id: string } | null;

/** Fixed colors: the picture that is saved as an image uses them too. */
export const COLORS: Record<TransitionColor, string> = {
  blue: "#2b5fd9",
  green: "#1d7a46",
  orange: "#a85100",
  red: "#b3261e",
  purple: "#7440b8",
  gray: "#566072",
};
export const STATE_MIME = "application/x-blueprint-state";
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

interface Drag {
  kind: "state" | "transition";
  id: string;
  /** From the pointer to the node's corner. */
  dx: number;
  dy: number;
}

/**
 * The process as a drawing: states are boxes, transitions sit on the lines between them. Every
 * node is a button: arrow keys move it, Delete removes it and Enter opens it in the panel.
 */
export function Canvas({
  draft,
  labels,
  selection,
  onSelect,
  onChange,
  onConnect,
  onRemove,
  onDropState,
}: {
  draft: ProcessDraft;
  labels: ReadonlyMap<string, string>;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  onChange: (draft: ProcessDraft) => void;
  onConnect: (from: string, to: string) => void;
  onRemove: (node: NonNullable<Selection>) => void;
  onDropState: (value: string, at: { x: number; y: number }) => void;
}) {
  const t = useUiTranslations();
  const hint = useId();
  const arrow = useId();
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [line, setLine] = useState<{ from: string; x: number; y: number } | null>(null);
  const size = canvasSize(draft);
  const label = (value: string) => labels.get(value) ?? value;

  const at = (event: { clientX: number; clientY: number }) => {
    const box = surface.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const place = (kind: Drag["kind"], id: string, x: number, y: number) => {
    const next = { x: snap(x), y: snap(y) };
    onChange(
      kind === "state"
        ? {
            ...draft,
            states: draft.states.map((item) => (item.value === id ? { ...item, ...next } : item)),
          }
        : {
            ...draft,
            transitions: draft.transitions.map((item) =>
              item.id === id ? { ...item, ...next } : item,
            ),
          },
    );
  };
  /** Moving, opening and removing one node, by pointer or keyboard. */
  const handlers = (kind: Drag["kind"], id: string, x: number, y: number) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      const point = at(event);
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = { kind, id, dx: x - point.x, dy: y - point.y };
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const moving = drag.current;
      if (!moving) return;
      const point = at(event);
      const next = { x: snap(point.x + moving.dx), y: snap(point.y + moving.dy) };
      if (next.x !== x || next.y !== y) place(kind, id, next.x, next.y);
    },
    onPointerUp: () => {
      drag.current = null;
    },
    onPointerCancel: () => {
      drag.current = null;
    },
    onClick: () => onSelect({ kind, id }),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      const step = ARROWS[event.key];
      if (step) {
        event.preventDefault();
        const length = event.shiftKey ? GRID * 5 : GRID;
        place(kind, id, x + step[0] * length, y + step[1] * length);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        onRemove({ kind, id });
      }
    },
  });
  const chosen = (kind: Drag["kind"], id: string) =>
    selection?.kind === kind && selection.id === id;
  const start = line && draft.states.find(({ value }) => value === line.from);

  return (
    <section
      aria-label={t("blueprints.canvas")}
      aria-describedby={hint}
      className="min-h-[640px] min-w-0 grow overflow-auto rounded-md border border-border"
    >
      <p id={hint} className="border-b border-border px-3 py-2 text-sm text-text-muted">
        {t("blueprints.canvasHint")}
      </p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the panel adds states by button */}
      <div
        ref={surface}
        className="relative bg-surface"
        style={{
          ...size,
          backgroundImage: "radial-gradient(#c5ccd9 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes(STATE_MIME)) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes(STATE_MIME)) return;
          event.preventDefault();
          const point = at(event);
          onDropState(event.dataTransfer.getData(STATE_MIME), {
            x: point.x - NODE.width / 2,
            y: point.y - NODE.stateHeight / 2,
          });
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
              <path d="M0 0 10 5 0 10z" fill="#566072" />
            </marker>
          </defs>
          {edgesOf(draft).map((edge) => (
            <line
              key={edge.key}
              x1={edge.start.x}
              y1={edge.start.y}
              x2={edge.end.x}
              y2={edge.end.y}
              stroke="#566072"
              strokeWidth={chosen("transition", edge.transitionId) ? 2.5 : 1.25}
              strokeDasharray={edge.dashed ? "5 4" : undefined}
              markerEnd={edge.arrow ? `url(#${arrow})` : undefined}
            />
          ))}
          {line && start && (
            <line
              x1={start.x + NODE.width / 2}
              y1={start.y + NODE.stateHeight}
              x2={line.x}
              y2={line.y}
              stroke={COLORS.blue}
              strokeWidth={2}
            />
          )}
        </svg>
        {draft.states.map(({ value, x, y }) => (
          <div key={`state:${value}`} className="absolute" style={{ left: x, top: y }}>
            <button
              type="button"
              aria-label={t("blueprints.stateNamed", { name: label(value) })}
              aria-pressed={chosen("state", value)}
              className={`block touch-none truncate rounded-md border bg-surface px-2 text-sm font-semibold text-text shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                chosen("state", value) ? "border-primary ring-1 ring-primary" : "border-border"
              }`}
              style={{ width: NODE.width, height: NODE.stateHeight }}
              {...handlers("state", value, x, y)}
            >
              {label(value)}
            </button>
            {/* Pointer shortcut; the state's panel connects states without it. */}
            <span
              aria-hidden="true"
              data-connect={value}
              title={t("blueprints.connectHint")}
              className="absolute -bottom-2 left-1/2 size-4 -translate-x-1/2 cursor-crosshair touch-none rounded-full border-2 border-primary bg-surface"
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture?.(event.pointerId);
                setLine({ from: value, ...at(event) });
              }}
              onPointerMove={(event) => {
                if (line) setLine({ from: value, ...at(event) });
              }}
              onPointerCancel={() => setLine(null)}
              onPointerUp={(event) => {
                if (!line) return;
                setLine(null);
                const point = at(event);
                const target = draft.states.find(
                  (state) =>
                    point.x >= state.x &&
                    point.x <= state.x + NODE.width &&
                    point.y >= state.y &&
                    point.y <= state.y + NODE.stateHeight,
                );
                if (target) onConnect(value, target.value);
              }}
            />
          </div>
        ))}
        {draft.transitions.map(({ id, name, color, common, fromAll, x, y }) => (
          <button
            key={id}
            type="button"
            aria-label={t("blueprints.transitionNamed", { name })}
            aria-pressed={chosen("transition", id)}
            className={`absolute touch-none outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
              chosen("transition", id) ? "ring-2 ring-primary" : ""
            }`}
            style={{ left: x, top: y, width: NODE.width, height: NODE.transitionHeight }}
            {...handlers("transition", id, x, y)}
          >
            <span
              className="flex size-full items-center justify-center px-5 text-sm text-white"
              style={{
                background: COLORS[color],
                clipPath: "polygon(8% 0, 92% 0, 100% 100%, 0 100%)",
              }}
            >
              <span className="truncate">{name}</span>
            </span>
            {common && (
              <span
                title={t(fromAll ? "blueprints.fromAll" : "blueprints.common")}
                className="absolute -right-1 -top-2 flex size-5 items-center justify-center rounded-full border border-border bg-surface text-xs font-semibold text-text"
              >
                C
              </span>
            )}
          </button>
        ))}
        {draft.states.length === 0 && (
          <p className="absolute inset-x-0 top-24 text-center text-md text-text-muted">
            {t("blueprints.canvasEmpty")}
          </p>
        )}
      </div>
    </section>
  );
}
