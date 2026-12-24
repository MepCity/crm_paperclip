"use client";

import { usePreference } from "@/lib/preferences";

export const MIN_COLUMN_WIDTH = 80;
export const MAX_COLUMN_WIDTH = 800;

export type ColumnWidths = Readonly<Record<string, number>>;

export const clampColumnWidth = (width: number): number =>
  Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));

/** The stored text could have been edited in the browser, so only usable widths are kept. */
export function parseColumnWidths(text: string): ColumnWidths {
  try {
    const value = JSON.parse(text) as unknown;
    if (typeof value !== "object" || value === null) return {};
    return Object.fromEntries(
      Object.entries(value).flatMap(([field, width]) =>
        typeof width === "number" && Number.isFinite(width)
          ? [[field, clampColumnWidth(width)]]
          : [],
      ),
    );
  } catch {
    return {};
  }
}

/** The widths a person gave the columns of one list view; every other column has the default. */
export function useColumnWidths(module: string, viewId: string) {
  const [stored, store] = usePreference(`list-column-widths:${module}:${viewId}`, "{}");
  const widths = parseColumnWidths(stored);
  return {
    widths,
    /** Null gives the column its default width back. */
    resize(field: string, width: number | null) {
      const { [field]: _, ...others } = widths;
      store(
        JSON.stringify(width === null ? others : { ...others, [field]: clampColumnWidth(width) }),
      );
    },
    /** Absent while every column has its default width. */
    reset: Object.keys(widths).length > 0 ? () => store("{}") : undefined,
  };
}
