"use client";

import { useRef } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { clampColumnWidth, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from "./column-widths";

const KEY_STEP = 20;

/**
 * The edge of a column header: drag it, or move it with the arrow keys. A double click or
 * Delete gives the column its default width back.
 */
export function ColumnResizeHandle({
  label,
  width,
  onDraft,
  onResize,
}: {
  label: string;
  /** Width the person gave the column; undefined while it has the default. */
  width: number | undefined;
  /** Width while the edge is being dragged; null once that is over. */
  onDraft: (width: number | null) => void;
  onResize: (width: number | null) => void;
}) {
  const t = useUiTranslations();
  const drag = useRef<{ x: number; width: number; next: number | null } | null>(null);
  const currentWidth = (handle: HTMLElement) =>
    width ?? handle.closest("th")?.getBoundingClientRect().width ?? MIN_COLUMN_WIDTH;
  const stop = (keep: boolean) => {
    const next = drag.current?.next ?? null;
    drag.current = null;
    onDraft(null);
    if (keep && next !== null) onResize(next);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a rule cannot take focus or be dragged.
    <div
      role="separator"
      tabIndex={0}
      data-part="resize"
      aria-orientation="vertical"
      aria-label={t("recordTools.lists.resizeColumn", { column: label })}
      aria-valuemin={MIN_COLUMN_WIDTH}
      aria-valuemax={MAX_COLUMN_WIDTH}
      aria-valuenow={width ?? 200}
      title={t("recordTools.lists.resizeHelp")}
      className="absolute top-0 right-0 z-10 h-full w-2 cursor-col-resize touch-none outline-none hover:bg-(--color-panel-border) focus-visible:bg-(--color-focus-ring)"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { x: event.clientX, width: currentWidth(event.currentTarget), next: null };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        const moved = event.clientX - drag.current.x;
        if (moved === 0 && drag.current.next === null) return;
        drag.current.next = clampColumnWidth(drag.current.width + moved);
        onDraft(drag.current.next);
      }}
      onPointerUp={() => stop(true)}
      onPointerCancel={() => stop(false)}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(event) => {
        if (event.key === "Delete" || event.key === "Backspace") onResize(null);
        else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
          onResize(
            clampColumnWidth(
              currentWidth(event.currentTarget) +
                (event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP),
            ),
          );
        else return;
        event.preventDefault();
      }}
    />
  );
}
