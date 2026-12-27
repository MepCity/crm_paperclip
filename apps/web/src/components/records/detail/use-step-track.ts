"use client";

import { type UIEvent, useCallback, useEffect, useRef, useState } from "react";
import { recordMotionAllowed } from "./record-page-motion";

function edges(element: HTMLElement) {
  return {
    start: element.scrollLeft <= 1,
    end: element.scrollLeft + element.clientWidth >= element.scrollWidth - 1,
  };
}

/**
 * Horizontal scrolling of a status or stage bar: whether its steps overflow, the arrow buttons,
 * and keeping the step marked `aria-current` in sight. A newly chosen step slides to the middle;
 * the first draw moves only when that step would be out of view.
 */
export function useStepTrack(current: string | null) {
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLOListElement>(null);
  const shown = useRef<string | null>(null);
  const [overflow, setOverflow] = useState(false);
  const [scroll, setScroll] = useState({ start: true, end: false });

  useEffect(() => {
    const measure = () => {
      const element = viewport.current;
      if (!element) return;
      setOverflow(element.scrollWidth > element.clientWidth + 1);
      setScroll(edges(element));
    };
    const observer = new ResizeObserver(measure);
    if (viewport.current) observer.observe(viewport.current);
    if (track.current) observer.observe(track.current);
    measure();
    document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const changed = shown.current !== null && shown.current !== current;
    shown.current = current ?? "";
    const element = viewport.current;
    const step = track.current?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!element || !step) return;
    const view = element.getBoundingClientRect();
    const box = step.getBoundingClientRect();
    if (!changed && box.left >= view.left && box.right <= view.right) return;
    element.scrollBy?.({
      left: box.left + box.width / 2 - (view.left + view.width / 2),
      behavior: changed && recordMotionAllowed() ? "smooth" : "auto",
    });
  }, [current]);

  const move = useCallback((direction: number) => {
    const element = viewport.current;
    element?.scrollBy({
      left: (direction * element.clientWidth) / 2,
      behavior: recordMotionAllowed() ? "smooth" : "auto",
    });
  }, []);
  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScroll(edges(event.currentTarget));
  }, []);
  return { viewport, track, overflow, scroll, move, onScroll };
}
