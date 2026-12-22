"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Pixels a pointer must travel before a press on an item becomes a drag. */
export const DRAG_THRESHOLD_PX = 4;

/**
 * One pointer gesture on a calendar grid, from press to release. While it runs, moves and the
 * release are read from the window, so leaving the grid neither loses nor ends it; Escape and a
 * cancelled pointer drop it without effect.
 */
export function useGridPointer<A extends { x: number; y: number; moved: boolean }>(handlers: {
  move: (action: A, event: PointerEvent) => A;
  finish: (action: A, event: PointerEvent) => void;
}) {
  const [action, setAction] = useState<A | null>(null);
  const actionRef = useRef<A | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const set = useCallback((next: A | null) => {
    actionRef.current = next;
    setAction(next);
  }, []);
  const active = action !== null;
  useEffect(() => {
    if (!active) return;
    const move = (event: PointerEvent) => {
      const current = actionRef.current;
      if (!current) return;
      const moved =
        current.moved ||
        Math.abs(event.clientX - current.x) > DRAG_THRESHOLD_PX ||
        Math.abs(event.clientY - current.y) > DRAG_THRESHOLD_PX;
      set(handlersRef.current.move({ ...current, moved }, event));
    };
    const up = (event: PointerEvent) => {
      const current = actionRef.current;
      set(null);
      if (current) handlersRef.current.finish(handlersRef.current.move(current, event), event);
    };
    const cancel = () => set(null);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [active, set]);
  return { action, start: (next: A) => set(next) };
}
