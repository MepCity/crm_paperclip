import type { SettingsChange, ViewListSettings } from "@crm/core/records";

export const MIN_COLUMN_WIDTH = 80;
export const MAX_COLUMN_WIDTH = 800;

export type ColumnWidths = Readonly<Record<string, number>>;

export const clampColumnWidth = (width: number): number =>
  Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));

/** Widths an older version kept as text in the browser; only usable ones are kept. */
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
export function columnWidthsOf(
  { widths = {} }: ViewListSettings,
  change: (settings: SettingsChange<ViewListSettings>) => void,
) {
  return {
    widths,
    /** Null gives the column its default width back. */
    resize(field: string, width: number | null) {
      const { [field]: _, ...others } = widths;
      const next = width === null ? others : { ...others, [field]: clampColumnWidth(width) };
      change({ widths: Object.keys(next).length ? next : null });
    },
    /** Absent while every column has its default width. */
    reset: Object.keys(widths).length > 0 ? () => change({ widths: null }) : undefined,
  };
}
