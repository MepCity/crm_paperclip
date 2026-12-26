import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import type { FieldKind } from "./field-draft";
import type { FieldPosition } from "./layouts-api";

export type LayoutDrag =
  | { type: "newField"; kind: FieldKind }
  | { type: "field"; id: string }
  | { type: "newSection" }
  | { type: "section"; id: string };

type Destination = { type: "column"; position: FieldPosition } | { type: "section"; index: number };
const DRAG_TYPE = "application/x-crm-layout-item";

export function useLayoutDrag(onDrop: (item: LayoutDrag, destination: Destination) => void) {
  const active = useRef<LayoutDrag | null>(null);
  const [dragging, setDragging] = useState<LayoutDrag | null>(null);
  const [landing, setLanding] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const speed = useRef(0);
  const frame = useRef<number | null>(null);

  const stopScroll = useCallback(() => {
    speed.current = 0;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);

  useEffect(() => stopScroll, [stopScroll]);

  function finish() {
    active.current = null;
    setDragging(null);
    setLanding(null);
    stopScroll();
  }

  function autoScroll(event: DragEvent) {
    if (!active.current || !scroll.current) return;
    const { top, bottom } = scroll.current.getBoundingClientRect();
    const edge = 56;
    const upper = event.clientY - top;
    const lower = bottom - event.clientY;
    speed.current =
      upper < edge
        ? -Math.min(24, (edge - upper) / 2)
        : lower < edge
          ? Math.min(24, (edge - lower) / 2)
          : 0;
    if (!speed.current) {
      stopScroll();
      return;
    }
    if (frame.current !== null) return;
    const tick = () => {
      scroll.current?.scrollBy(0, speed.current);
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
      setDragging(item);
      event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
      event.dataTransfer.effectAllowed = item.type.startsWith("new") ? "copy" : "move";
    },
    onDragEnd: finish,
  });

  const target = (key: string, destination: Destination) => {
    const matches = (item: LayoutDrag) =>
      (destination.type === "section") === (item.type === "section" || item.type === "newSection");
    return {
      "data-drop-active": landing === key || undefined,
      onDragOver(event: DragEvent) {
        const item = active.current;
        if (!item || !matches(item)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = item.type.startsWith("new") ? "copy" : "move";
        setLanding(key);
        autoScroll(event);
      },
      onDragLeave(event: DragEvent) {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setLanding((current) => (current === key ? null : current));
      },
      onDrop(event: DragEvent) {
        const item = active.current;
        if (!item || !matches(item)) return;
        event.preventDefault();
        event.stopPropagation();
        finish();
        onDrop(item, destination);
      },
    };
  };

  return { source, target, scroll, dragging, autoScroll, stopScroll };
}

export type LayoutDragControls = ReturnType<typeof useLayoutDrag>;
