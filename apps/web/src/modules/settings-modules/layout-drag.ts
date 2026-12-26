import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import type { FieldKind } from "./field-draft";
import { type LayoutDestination, type LayoutPoint, layoutDropAt } from "./layout-drop";

export type LayoutDrag =
  | { type: "newField"; kind: FieldKind }
  | { type: "field"; id: string; fromCanvas?: true }
  | { type: "newSection" }
  | { type: "section"; id: string };

const DRAG_TYPE = "application/x-crm-layout-item";
const SCROLL_EDGE = 24;
const SCROLL_DELAY = 150;
const pointOf = ({ clientX, clientY }: DragEvent): LayoutPoint => ({ x: clientX, y: clientY });

export function useLayoutDrag(onDrop: (item: LayoutDrag, destination: LayoutDestination) => void) {
  const active = useRef<LayoutDrag | null>(null);
  const [landing, setLanding] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const pointer = useRef<LayoutPoint | null>(null);
  const frame = useRef<number | null>(null);

  const stopScroll = useCallback(() => {
    pointer.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);

  useEffect(() => stopScroll, [stopScroll]);

  function finish() {
    active.current = null;
    setLanding(null);
    stopScroll();
  }

  function accept(event: DragEvent, item: LayoutDrag) {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = item.type.startsWith("new") ? "copy" : "move";
  }

  function leave(event: DragEvent) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
      return;
    setLanding(null);
    stopScroll();
  }

  function scrollSpeed(box: HTMLElement, point: LayoutPoint) {
    const { top, bottom } = box.getBoundingClientRect();
    if (point.y < top + SCROLL_EDGE && box.scrollTop > 0)
      return -Math.min(18, (top + SCROLL_EDGE - point.y) / 2);
    if (point.y > bottom - SCROLL_EDGE && box.scrollTop + box.clientHeight < box.scrollHeight)
      return Math.min(18, (point.y - bottom + SCROLL_EDGE) / 2);
    return 0;
  }

  function startScroll(box: HTMLElement, point: LayoutPoint) {
    if (!scrollSpeed(box, point)) {
      stopScroll();
      return;
    }
    pointer.current = point;
    if (frame.current !== null) return;
    const started = performance.now();
    const tick = (now: number) => {
      const item = active.current;
      const point = pointer.current;
      if (!item || !point) return stopScroll();
      const speed = scrollSpeed(box, point);
      if (!speed) return stopScroll();
      if (now - started >= SCROLL_DELAY) {
        const before = box.scrollTop;
        box.scrollTop += speed;
        if (before === box.scrollTop) return stopScroll();
        setLanding(layoutDropAt(box, item, point).key);
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }

  const source = (item: LayoutDrag) => ({
    draggable: true,
    onDragStart(event: DragEvent) {
      if (event.target instanceof HTMLInputElement) {
        event.preventDefault();
        return;
      }
      event.stopPropagation();
      active.current = item;
      event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
      event.dataTransfer.effectAllowed = item.type.startsWith("new") ? "copy" : "move";
    },
    onDragEnd: finish,
  });

  const canvas = {
    onDragOver(event: DragEvent<HTMLDivElement>) {
      const item = active.current;
      if (!item) return;
      accept(event, item);
      const point = pointOf(event);
      setLanding(layoutDropAt(event.currentTarget, item, point).key);
      startScroll(event.currentTarget, point);
    },
    onDragLeave: leave,
    onDrop(event: DragEvent<HTMLDivElement>) {
      const item = active.current;
      if (!item) return;
      accept(event, item);
      const { destination } = layoutDropAt(event.currentTarget, item, pointOf(event));
      finish();
      onDrop(item, destination);
    },
  };

  const palette = {
    onDragOver(event: DragEvent) {
      const item = active.current;
      if (item?.type !== "field" || !item.fromCanvas) return;
      accept(event, item);
      stopScroll();
      setLanding("palette");
    },
    onDragLeave: leave,
    onDrop(event: DragEvent) {
      const item = active.current;
      if (item?.type !== "field" || !item.fromCanvas) return;
      accept(event, item);
      finish();
      onDrop(item, { type: "palette" });
    },
  };

  return { source, canvas, palette, scroll, landing };
}

export type LayoutDragControls = ReturnType<typeof useLayoutDrag>;
