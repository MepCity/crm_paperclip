"use client";

import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  BOX,
  type Box,
  bounds,
  boxTowards,
  centred,
  drawLines,
  fitted,
  isInView,
  type Line,
  placeBoxes,
  type Rect,
  SCALE,
  type Size,
  type View,
  zoomed,
} from "./layout";
import type { DataModel, Entity, EntityKind, ModelField } from "./model";
import type { ModelNames } from "./names";

export type Picked = { kind: "entity" | "connection"; id: string } | null;

/** The stripe that tells the kinds apart; the kind also stands in the box as a word. */
export const STRIPES: Record<EntityKind, string> = {
  system: "var(--color-map-system)",
  made: "var(--color-map-made)",
  subform: "var(--color-map-subform)",
  linking: "var(--color-map-linking)",
  history: "var(--color-map-history)",
  attached: "var(--color-map-history)",
};
const LINE = { plain: "var(--color-map-line)", picked: "var(--color-flow-line-picked)" } as const;
export const dashOf = (line: Line): string | undefined =>
  line.connections.every(({ kind }) => kind === "subform")
    ? "3 4"
    : line.connections.every(({ kind }) => kind === "list")
      ? "8 5"
      : undefined;

const STEP = 1.25;
const ARROWS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] as const;
/** jsdom and a map that is not laid out yet have no size. */
const NO_SIZE: Size = { width: 1000, height: 640 };

export function ModelMap({
  model,
  names,
  fieldsOf,
  developer,
  picked,
  onPick,
  goTo,
}: {
  model: DataModel;
  names: ModelNames;
  fieldsOf: (entity: Entity) => readonly ModelField[];
  developer: boolean;
  picked: Picked;
  onPick: (picked: Picked) => void;
  /** The entity to bring into the middle; a new object asks again. */
  goTo: { id: string } | null;
}) {
  const t = useUiTranslations();
  const hint = useId();
  const arrow = useId();
  const [window, setWindow] = useState<Size>(NO_SIZE);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const entities = useMemo(
    () => new Map(model.entities.map((entity) => [entity.id, entity])),
    [model],
  );
  const boxes = useMemo(
    () =>
      placeBoxes(model, (id) => {
        const entity = entities.get(id);
        return entity ? fieldsOf(entity).length : 0;
      }),
    [model, entities, fieldsOf],
  );
  const lines = useMemo(() => drawLines(model.connections, boxes), [model, boxes]);
  const area = useMemo(() => bounds(boxes.values()), [boxes]);
  const [view, setView] = useState<View>(() => fitted(area, NO_SIZE));
  /** The one box the Tab key reaches. */
  const [current, setCurrent] = useState<string | null>(null);
  const moveFocus = useRef(false);
  const active = current && boxes.has(current) ? current : (model.entities[0]?.id ?? null);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width && height)
        setWindow((old) =>
          old.width === width && old.height === height ? old : { width, height },
        );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Another drawing starts with everything in sight; opening the details only narrows the window.
  const size = useRef(window);
  size.current = window;
  const sized = window !== NO_SIZE;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `sized` says that the size is known
  useEffect(() => setView(fitted(area, size.current)), [area, sized]);
  useEffect(() => {
    const box = goTo && boxes.get(goTo.id);
    if (!box) return;
    setCurrent(box.id);
    setView((old) => centred(box, size.current, Math.max(old.scale, 0.8)));
  }, [goTo, boxes]);

  // React listens to wheels passively, which would zoom or scroll the page as well.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      setView((old) =>
        event.ctrlKey || event.metaKey
          ? zoomed(old, Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) / 100), at)
          : { ...old, x: old.x - event.deltaX, y: old.y - event.deltaY },
      );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const zoom = (factor: number) =>
    setView((old) => zoomed(old, factor, { x: window.width / 2, y: window.height / 2 }));
  const fit = () => setView(fitted(area, window));

  const visit = (box: Box) => {
    moveFocus.current = true;
    setCurrent(box.id);
    setView((old) => (isInView(box, old, window, -40) ? old : centred(box, window, old.scale)));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another box is current
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    frame.current?.querySelector<HTMLElement>('[data-entity][tabindex="0"]')?.focus({
      preventScroll: true,
    });
  }, [active]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = ARROWS.find((key) => key === event.key);
    const from = active ? boxes.get(active) : undefined;
    if (direction && from) {
      const next = boxTowards(boxes.values(), from, direction);
      if (next) visit(next);
    } else if (event.key === "+" || event.key === "=") zoom(STEP);
    else if (event.key === "-") zoom(1 / STEP);
    else if (event.key === "0") fit();
    else if (event.key === "Escape" && picked) onPick(null);
    else return;
    event.preventDefault();
  };

  const isPicked = useCallback(
    (line: Line) =>
      picked !== null &&
      (picked.kind === "entity"
        ? line.from === picked.id || line.to === picked.id
        : line.connections.some(({ id }) => id === picked.id)),
    [picked],
  );
  const bright = useMemo(() => lines.filter(isPicked), [lines, isPicked]);
  const near = useMemo(() => {
    if (!bright.length && picked?.kind !== "entity") return null;
    return new Set([
      ...bright.flatMap(({ from, to }) => [from, to]),
      ...(picked?.kind === "entity" ? [picked.id] : []),
    ]);
  }, [bright, picked]);
  const pickLine = useCallback(
    (line: Line) => {
      const [first] = line.connections;
      if (first) onPick({ kind: "connection", id: first.id });
    },
    [onPick],
  );
  const pickBox = useCallback(
    (id: string) => {
      setCurrent(id);
      onPick({ kind: "entity", id });
    },
    [onPick],
  );
  const connections = useMemo(() => {
    const count = new Map<string, number>();
    for (const { from, to } of model.connections)
      for (const id of new Set([from, to])) count.set(id, (count.get(id) ?? 0) + 1);
    return count;
  }, [model]);
  const compact = view.scale < SCALE.names;
  const shown = [...boxes.values()].filter(
    (box) => box.id === active || isInView(box, view, window, 200),
  );

  return (
    <section
      aria-label={t("dataModel.region")}
      aria-describedby={hint}
      className="relative flex min-w-0 grow flex-col rounded-md border border-border"
    >
      <p id={hint} className="border-b border-border px-3 py-2 text-sm text-text-muted">
        {t("dataModel.hint")}
      </p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the boxes inside take the keys */}
      <div
        ref={frame}
        data-model-map
        className="relative min-h-[560px] grow cursor-grab touch-none overflow-hidden bg-bg active:cursor-grabbing"
        onKeyDown={onKeyDown}
        onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
          if (event.button !== 0 || (event.target as Element).closest("button,[data-line]")) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, moved: false };
        }}
        onPointerMove={(event) => {
          const from = drag.current;
          if (!from) return;
          const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
          if (!from.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
          drag.current = { x: event.clientX, y: event.clientY, moved: true };
          setView((old) => ({ ...old, x: old.x + dx, y: old.y + dy }));
        }}
        onPointerUp={() => {
          if (drag.current && !drag.current.moved) onPick(null);
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          <Lines lines={lines} arrow={arrow} dimmed={near !== null} onPick={pickLine} />
          {shown.map((box) => {
            const entity = entities.get(box.id);
            return entity ? (
              <EntityBox
                key={box.id}
                box={box}
                entity={entity}
                fields={fieldsOf(entity)}
                names={names}
                developer={developer}
                compact={compact}
                focusable={box.id === active}
                picked={picked?.kind === "entity" && picked.id === box.id}
                dimmed={near !== null && !near.has(box.id)}
                connections={connections.get(box.id) ?? 0}
                onPick={pickBox}
              />
            ) : null;
          })}
          <Lines
            lines={bright}
            arrow={`${arrow}-bright`}
            bright
            label={compact ? undefined : labelOf}
            onPick={pickLine}
          />
        </div>
        {!model.entities.length && (
          <p className="absolute inset-x-0 top-24 text-center text-md text-text-muted">
            {t("dataModel.empty")}
          </p>
        )}
        <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-md border border-border bg-surface p-1 shadow-sm">
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("dataModel.zoomOut")}
            onPress={() => zoom(1 / STEP)}
          >
            <ZoomOut className="size-4" aria-hidden />
          </Button>
          <span className="w-12 text-center text-sm text-text" data-zoom>
            {t("dataModel.zoom", { percent: Math.round(view.scale * 100) })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("dataModel.zoomIn")}
            onPress={() => zoom(STEP)}
          >
            <ZoomIn className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" aria-label={t("dataModel.fit")} onPress={fit}>
            <Maximize className="size-4" aria-hidden />
          </Button>
        </div>
        <MiniMap
          boxes={boxes}
          area={area}
          view={view}
          window={window}
          kindOf={(id) => entities.get(id)?.kind ?? "system"}
          onMove={(x, y) =>
            setView((old) => ({
              ...old,
              x: window.width / 2 - x * old.scale,
              y: window.height / 2 - y * old.scale,
            }))
          }
        />
      </div>
    </section>
  );

  function labelOf(line: Line): string {
    const [first, ...rest] = line.connections;
    return first ? `${names.through(first)}${rest.length ? ` +${rest.length}` : ""}` : "";
  }
}

const Lines = memo(function Lines({
  lines,
  arrow,
  bright,
  dimmed,
  label,
  onPick,
}: {
  lines: readonly Line[];
  arrow: string;
  bright?: boolean;
  dimmed?: boolean;
  label?: (line: Line) => string;
  onPick: (line: Line) => void;
}) {
  const colour = bright ? LINE.picked : LINE.plain;
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 size-px overflow-visible"
      opacity={dimmed ? 0.35 : 1}
    >
      <defs>
        <marker
          id={arrow}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerUnits="userSpaceOnUse"
          markerWidth="10"
          markerHeight="10"
          orient="auto-start-reverse"
        >
          <path d="M0 0 10 5 0 10z" fill={colour} />
        </marker>
      </defs>
      {lines.map((line) => {
        const both = line.connections.some(
          ({ kind }) => kind === "multiLookup" || kind === "manyToMany",
        );
        const text = label?.(line);
        return (
          <g key={line.id}>
            <path
              d={line.path}
              fill="none"
              stroke={colour}
              strokeWidth={bright ? 2.5 : 1.5}
              strokeDasharray={dashOf(line)}
              markerEnd={`url(#${arrow})`}
              markerStart={both ? `url(#${arrow})` : undefined}
            />
            {/* Wide enough to hit; the details of an entity name the same connections as buttons. */}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer shortcut only */}
            <path
              data-line={line.id}
              d={line.path}
              fill="none"
              stroke="transparent"
              strokeWidth={14}
              className="pointer-events-auto cursor-pointer"
              onClick={() => onPick(line)}
            />
            {text && (
              <text
                x={line.middle.x}
                y={line.middle.y - 5}
                textAnchor="middle"
                fontSize={12}
                fontWeight={600}
                fill="var(--color-map-frame)"
                stroke="var(--color-map-label)"
                strokeWidth={4}
                paintOrder="stroke"
              >
                {text}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
});

const EntityBox = memo(function EntityBox({
  box,
  entity,
  fields,
  names,
  developer,
  compact,
  focusable,
  picked,
  dimmed,
  connections,
  onPick,
}: {
  box: Box;
  entity: Entity;
  fields: readonly ModelField[];
  names: ModelNames;
  developer: boolean;
  compact: boolean;
  focusable: boolean;
  picked: boolean;
  dimmed: boolean;
  connections: number;
  onPick: (id: string) => void;
}) {
  const t = useUiTranslations();
  const name = names.entity(entity.id);
  return (
    <div
      className={`absolute overflow-hidden rounded-md border bg-surface shadow-sm ${
        picked ? "border-primary ring-2 ring-primary" : "border-border"
      } ${dimmed ? "opacity-40" : ""}`}
      style={{
        left: box.x,
        top: box.y,
        width: BOX.width,
        height: box.height,
        borderTop: `4px solid ${STRIPES[entity.kind]}`,
      }}
    >
      <button
        type="button"
        data-entity={entity.id}
        tabIndex={focusable ? 0 : -1}
        aria-pressed={picked}
        aria-label={t("dataModel.box", {
          name,
          kind: names.kind(entity),
          fields: entity.fields.length,
          connections,
        })}
        className={`flex w-full flex-col justify-center px-3 text-left outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring ${compact ? "h-full" : ""}`}
        style={compact ? undefined : { height: BOX.head - 4 }}
        onClick={() => onPick(entity.id)}
      >
        <span
          className={
            compact
              ? `${box.height < 70 ? "line-clamp-1" : "line-clamp-2"} text-[27px] font-semibold leading-tight text-text`
              : "w-full truncate text-sm font-semibold text-text"
          }
        >
          {name}
        </span>
        {!compact && (
          <span className="w-full truncate text-xs text-text-muted">
            {developer ? entity.apiName : names.kind(entity)}
            {entity.hidden ? ` (${t("dataModel.hidden")})` : ""}
          </span>
        )}
      </button>
      {!compact && fields.length > 0 && (
        <ul className="border-t border-border text-xs">
          {fields.slice(0, BOX.rows).map((field) => (
            <li
              key={field.apiName}
              className="flex items-center gap-2 px-3"
              style={{ height: BOX.row }}
            >
              <span className={`truncate text-text ${developer ? "font-mono" : ""}`}>
                {developer ? field.apiName : names.field(entity, field)}
              </span>
              <span className="ml-auto max-w-[45%] shrink-0 truncate text-text-muted">
                {names.type(field)}
              </span>
            </li>
          ))}
          {fields.length > BOX.rows && (
            <li className="px-3 text-text-muted" style={{ height: BOX.row }}>
              {t("dataModel.more", { count: fields.length - BOX.rows })}
            </li>
          )}
        </ul>
      )}
    </div>
  );
});

const MINI = { width: 190, height: 120 } as const;
/** A small copy of the whole map; the keyboard has the arrow keys instead. */
function MiniMap({
  boxes,
  area,
  view,
  window,
  kindOf,
  onMove,
}: {
  boxes: ReadonlyMap<string, Box>;
  area: Rect;
  view: View;
  window: Size;
  kindOf: (id: string) => EntityKind;
  onMove: (x: number, y: number) => void;
}) {
  const scale = Math.min(MINI.width / (area.width + 80), MINI.height / (area.height + 80));
  const left = area.x - (MINI.width / scale - area.width) / 2;
  const top = area.y - (MINI.height / scale - area.height) / 2;
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    onMove((event.clientX - rect.left) / scale + left, (event.clientY - rect.top) / scale + top);
  };
  if (!boxes.size) return null;
  return (
    <svg
      aria-hidden="true"
      data-mini-map
      width={MINI.width}
      height={MINI.height}
      className="absolute bottom-3 right-3 cursor-pointer touch-none rounded-md border border-border bg-surface shadow-sm"
      onPointerDown={(event) => {
        event.stopPropagation();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        move(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons & 1) move(event);
      }}
    >
      {[...boxes.values()].map((box) => (
        <rect
          key={box.id}
          x={(box.x - left) * scale}
          y={(box.y - top) * scale}
          width={BOX.width * scale}
          height={Math.max(2, box.height * scale)}
          fill={STRIPES[kindOf(box.id)]}
          opacity={0.55}
        />
      ))}
      <rect
        x={(-view.x / view.scale - left) * scale}
        y={(-view.y / view.scale - top) * scale}
        width={(window.width / view.scale) * scale}
        height={(window.height / view.scale) * scale}
        fill="color-mix(in srgb, var(--color-flow-line-picked) 10%, transparent)"
        stroke={LINE.picked}
      />
    </svg>
  );
}
