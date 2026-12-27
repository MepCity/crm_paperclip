"use client";

import { type CSSProperties, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePreference } from "@/lib/preferences";
import {
  clampRailWidth,
  MAX_RAIL_WIDTH,
  MIN_RAIL_WIDTH,
  RAIL_WIDTH_PREFERENCE,
} from "./rail-width";

const KEY_STEP = 1;

export function useRailWidth() {
  // The default CSS width is already present on the server and during hydration.
  const [stored, setWidth] = usePreference(RAIL_WIDTH_PREFERENCE, 0);
  const [draft, setDraft] = useState<number | null>(null);
  const saved = stored !== 0 && Number.isFinite(stored);
  const width = draft ?? (saved ? clampRailWidth(stored) : MIN_RAIL_WIDTH);
  return {
    width,
    setWidth,
    setDraft,
    style: (draft !== null || saved ? { "--shell-rail-current-width": `${width}px` } : undefined) as
      | CSSProperties
      | undefined,
  };
}

export function RailResizeHandle({
  width,
  onDraft,
  onResize,
}: {
  width: number;
  onDraft: (width: number | null) => void;
  onResize: (width: number) => void;
}) {
  const t = useUiTranslations();
  const drag = useRef<{ id: number; x: number; width: number; next: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  function stop(id: number, keep: boolean) {
    if (drag.current?.id !== id) return;
    const next = drag.current.next;
    drag.current = null;
    setDragging(false);
    if (keep) onResize(next);
    onDraft(null);
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a rule cannot take focus or be dragged.
    <div
      role="separator"
      tabIndex={0}
      aria-controls="navigation-rail"
      aria-orientation="vertical"
      aria-label={t("shell.resizeRail")}
      aria-valuemin={MIN_RAIL_WIDTH}
      aria-valuemax={MAX_RAIL_WIDTH}
      aria-valuenow={width}
      data-dragging={dragging || undefined}
      className="shell-rail-resize"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const start = event.currentTarget.parentElement?.getBoundingClientRect().width || width;
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          width: start,
          next: clampRailWidth(start),
        };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.id !== event.pointerId) return;
        active.next = clampRailWidth(active.width + event.clientX - active.x);
        onDraft(active.next);
      }}
      onPointerUp={(event) => stop(event.pointerId, true)}
      onPointerCancel={(event) => stop(event.pointerId, false)}
      onLostPointerCapture={(event) => stop(event.pointerId, false)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current) {
          const { id } = drag.current;
          stop(id, false);
          if (event.currentTarget.hasPointerCapture?.(id))
            event.currentTarget.releasePointerCapture(id);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          onResize(clampRailWidth(width + (event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP)));
        } else return;
        event.preventDefault();
      }}
    />
  );
}
