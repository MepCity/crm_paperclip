"use client";

import type { ListStyle, PartOf } from "@crm/core/canvas/model";
import { printGeometry } from "@crm/core/canvas/print";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import type { ModuleFacts } from "../module-facts";
import { CanvasList, type CanvasRow, firstField } from "../render/list-view";
import { CanvasSheet } from "../render/view";
import { type Box, type Dragged, type Drop, findDrop } from "./drop";
import { partLabel } from "./labels";
import type { EditorStore } from "./store";
import type { Clip } from "./tree";
import "./stage.css";

export interface DragStart extends Dragged {
  label: string;
  /** What is added; a part that is moved has none. */
  clip?: Clip;
}
interface Drag extends DragStart {
  x: number;
  y: number;
  drop: Drop | null;
}

export interface StageProps {
  store: EditorStore;
  facts: ModuleFacts;
  rows: readonly CanvasRow[];
  listStyle: ListStyle | null;
  zoom: number;
  /** Width of the sheet in a preview; null uses the room there is. */
  width: number | null;
  preview: boolean;
  onKeyDown: (event: KeyboardEvent) => void;
  onDropped: (label: string, done: boolean) => void;
  /** Set to a function that starts dragging something from the panels. */
  dragRef: RefObject<((start: DragStart, event: ReactPointerEvent) => void) | null>;
}

const partAt = (sheet: HTMLElement, x: number, y: number): string | null => {
  for (const element of document.elementsFromPoint(x, y)) {
    if (!sheet.contains(element)) continue;
    const part = element.closest<HTMLElement>("[data-part], [data-tab]");
    return part && sheet.contains(part) ? (part.dataset.part ?? part.dataset.tab ?? null) : null;
  }
  return null;
};
const boxOfElement = (element: Element | null): Box | null => {
  if (!element) return null;
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
};

/** The sheet with the marks of the editor over it. The parts themselves are the page's own. */
export function Stage({
  store,
  facts,
  rows,
  listStyle,
  zoom,
  width,
  preview,
  onKeyDown,
  onDropped,
  dragRef,
}: StageProps) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const { definition, selected } = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    store.snapshot,
  );
  const print = definition.page.print && printGeometry(definition.page.print);
  const printHeight = print
    ? (print.itemHeight ?? (definition.page.print?.mode === "page" ? print.height : 0))
    : undefined;
  const scroller = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const label = useCallback(
    (id: string) => {
      const part = store.get().nodes[id];
      return part ? partLabel(part, facts, t, language) : "";
    },
    [store, facts, t, language],
  );

  const measure = useCallback((id: string | null): Box | null => {
    const root = sheet.current;
    if (!root) return null;
    if (id === null) return boxOfElement(root);
    return boxOfElement(root.querySelector(`[data-part="${id}"], [data-tab="${id}"]`));
  }, []);

  const begin = useCallback(
    (start: DragStart, event: ReactPointerEvent | PointerEvent) => {
      if (event.button !== 0) return;
      const from = { x: event.clientX, y: event.clientY };
      let current: Drag | null = null;
      let frame = 0;
      let last = from;
      const update = () => {
        frame = 0;
        const root = sheet.current;
        const view = scroller.current;
        if (!root || !view) return;
        const { x, y } = last;
        const window = view.getBoundingClientRect();
        const over = x > window.left && x < window.right && y > window.top && y < window.bottom;
        // Near the rim the sheet moves along.
        if (over) {
          if (y - window.top < 40) view.scrollTop -= 14;
          else if (window.bottom - y < 40) view.scrollTop += 14;
        }
        const drop = over
          ? findDrop(store.get(), store.kind, start, last, partAt(root, x, y), measure)
          : null;
        current = { ...start, x, y, drop };
        setDrag(current);
      };
      const move = (next: PointerEvent) => {
        last = { x: next.clientX, y: next.clientY };
        if (!current && Math.hypot(last.x - from.x, last.y - from.y) < 5) return;
        next.preventDefault();
        if (!frame) frame = requestAnimationFrame(update);
      };
      const stop = () => {
        cancelAnimationFrame(frame);
        setDrag(null);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("keydown", cancel, true);
      };
      const up = () => {
        if (frame) update();
        const dropped = current;
        stop();
        if (!dropped) return;
        const { drop, id, clip, label: name } = dropped;
        if (!drop) return;
        onDropped(
          name,
          id ? store.move(id, drop.slot) : clip ? store.insert(clip, drop.slot) !== null : false,
        );
        stage.current?.focus({ preventScroll: true });
      };
      const cancel = (key: globalThis.KeyboardEvent) => {
        if (key.key !== "Escape") return;
        key.stopPropagation();
        stop();
      };
      window.addEventListener("pointermove", move, { passive: false });
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("keydown", cancel, true);
    },
    [measure, onDropped, store],
  );
  useEffect(() => {
    dragRef.current = begin;
    return () => {
      dragRef.current = null;
    };
  }, [begin, dragRef]);

  // A part chosen in the layers comes into view.
  useEffect(() => {
    if (!selected || preview) return;
    sheet.current
      ?.querySelector(`[data-part="${selected}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected, preview]);

  const columnLabel = (column: PartOf<"column">) => {
    const name = firstField(store.get().nodes, column);
    return facts.fields.find((field) => field.apiName === name)?.label ?? "";
  };
  const empty = definition.root.length === 0;
  const first = rows[0];

  return (
    <div
      ref={scroller}
      className="ce-scroller"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) store.select(null);
      }}
    >
      <div
        ref={stage}
        role="application"
        aria-label={t("canvas.editor.sheet")}
        aria-describedby="canvas-editor-help"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the sheet takes the editor's keys
        tabIndex={0}
        className="ce-stage"
        data-preview={preview || undefined}
        data-dragging={drag ? true : undefined}
        style={
          print
            ? { width: `calc(${print.itemWidth}mm * ${zoom})`, maxWidth: "none" }
            : width
              ? { width: width * zoom, maxWidth: "none" }
              : undefined
        }
        onKeyDown={onKeyDown}
        onClickCapture={(event) => {
          // Nothing on the sheet does anything here, except the tabs of a preview.
          const tab = (event.target as HTMLElement).closest(
            "[data-tab], .canvas-section-title button",
          );
          if (!preview || !tab) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onPointerDownCapture={(event) => {
          if (preview || !sheet.current) return;
          const id = partAt(sheet.current, event.clientX, event.clientY);
          event.preventDefault();
          event.stopPropagation();
          stage.current?.focus({ preventScroll: true });
          store.select(id);
          const part = id ? store.get().nodes[id] : undefined;
          if (part) begin({ type: part.type, id: part.id, label: label(part.id) }, event);
        }}
        onPointerMove={(event) => {
          if (preview || drag || !sheet.current) return;
          setHovered(partAt(sheet.current, event.clientX, event.clientY));
        }}
        onPointerLeave={() => setHovered(null)}
      >
        <div ref={sheet} className="ce-sheet" style={{ zoom }} data-empty={empty || undefined}>
          {listStyle ? (
            <CanvasList
              store={store}
              rows={rows}
              language={language}
              listStyle={listStyle}
              label={t("canvas.editor.sheet")}
              columnLabel={columnLabel}
              editing={!preview}
            />
          ) : first ? (
            <CanvasSheet
              store={store}
              parts={first.parts}
              language={language}
              editing={!preview}
              className={store.kind.kind === "component" ? "ce-page ui-component" : "ce-page"}
              staticContent={Boolean(print && preview)}
              style={
                printHeight === undefined
                  ? undefined
                  : { minHeight: `${printHeight}mm`, maxWidth: "none" }
              }
            />
          ) : null}
          {empty ? <p className="ce-empty">{t("canvas.editor.empty")}</p> : null}
        </div>
        {preview ? null : (
          <Marks
            stage={stage}
            store={store}
            measure={measure}
            selected={selected}
            hovered={drag ? null : hovered}
            label={label}
            zoom={zoom}
            drag={drag}
          />
        )}
      </div>
      {drag ? (
        <div className="ce-ghost" style={{ left: drag.x + 12, top: drag.y + 10 }} aria-hidden>
          {drag.label}
        </div>
      ) : null}
    </div>
  );
}

/** Frames over the chosen and the pointed part, and the mark where a dragged one would go. */
function Marks({
  stage,
  store,
  measure,
  selected,
  hovered,
  label,
  zoom,
  drag,
}: {
  stage: RefObject<HTMLDivElement | null>;
  store: EditorStore;
  measure: (id: string | null) => Box | null;
  selected: string | null;
  hovered: string | null;
  label: (id: string) => string;
  zoom: number;
  drag: Drag | null;
}) {
  const [, redraw] = useState(0);
  // Fonts, sample records and the panels change sizes without a change of the design.
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const again = () => redraw((count) => count + 1);
    const observer = new ResizeObserver(again);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    const leave = store.subscribe(() => requestAnimationFrame(again));
    return () => {
      observer.disconnect();
      leave();
    };
  }, [stage, store]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the frames follow the zoom
  useLayoutEffect(() => redraw((count) => count + 1), [zoom, selected]);

  const origin = stage.current?.getBoundingClientRect();
  if (!origin) return null;
  const placed = (box: Box) => ({
    left: box.left - origin.left,
    top: box.top - origin.top,
    width: box.right - box.left,
    height: box.bottom - box.top,
  });
  const frame = (id: string | null, kind: "selected" | "hovered") => {
    const box = id ? measure(id) : null;
    return id && box ? (
      <div className="ce-frame" data-kind={kind} style={placed(box)}>
        <span data-below={box.top - origin.top < 18 || undefined}>{label(id)}</span>
      </div>
    ) : null;
  };
  return (
    <div className="ce-marks" aria-hidden>
      {hovered !== selected ? frame(hovered, "hovered") : null}
      {frame(selected, "selected")}
      {drag?.drop ? (
        <div
          className="ce-drop"
          data-frame={drag.drop.frame || undefined}
          style={placed(drag.drop.mark)}
        />
      ) : null}
    </div>
  );
}
