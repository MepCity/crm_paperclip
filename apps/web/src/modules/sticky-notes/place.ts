import { STICKY_NOTE_LIMITS, type StickyNote } from "@crm/core/sticky-notes/model";

export type Box = Pick<StickyNote, "x" | "y" | "width" | "height">;
export interface LaidOutNote extends Box {
  id: string;
  minimized?: boolean;
}
export interface Room {
  width: number;
  /** Down to the bottom bar. */
  height: number;
}

export const NEW_SIZE = { width: 300, height: 260 } as const;
/** What is left of a note that is made small. */
export const BAR_HEIGHT = 34;
export const STEP = 10;
export const BIG_STEP = 50;

const between = (value: number, low: number, high: number) =>
  Math.round(Math.max(low, Math.min(value, Math.max(low, high))));

/** Where a note is shown: never outside a window smaller than the one it was placed in. */
export function fit({ x, y, width, height }: Box, room: Room): Box {
  const w = Math.min(
    between(width, STICKY_NOTE_LIMITS.minWidth, STICKY_NOTE_LIMITS.maxSize),
    room.width,
  );
  const h = Math.min(
    between(height, STICKY_NOTE_LIMITS.minHeight, STICKY_NOTE_LIMITS.maxSize),
    room.height,
  );
  return {
    x: between(x, 0, room.width - w),
    y: between(y, 0, room.height - h),
    width: Math.round(w),
    height: Math.round(h),
  };
}

function fitsAtSaved(note: Box, room: Room): boolean {
  const fitted = fit(note, room);
  return (
    fitted.x === note.x &&
    fitted.y === note.y &&
    fitted.width === note.width &&
    fitted.height === note.height
  );
}

function columnLayout(
  ordered: readonly LaidOutNote[],
  room: Room,
  cols: number,
  gap: number,
  mode: "natural" | "shrink" | "scroll",
): Map<string, Box> | null {
  const minUsableWidth = Math.min(room.width, STICKY_NOTE_LIMITS.minWidth);
  const usableGap =
    room.width < minUsableWidth * cols + (cols + 1) * gap
      ? Math.max(0, Math.floor((room.width - minUsableWidth * cols) / (cols + 1)))
      : gap;
  const colWidth = Math.min(
    room.width,
    Math.max(1, Math.floor((room.width - (cols + 1) * usableGap) / cols)),
  );

  interface ColumnItem {
    note: LaidOutNote;
    width: number;
    prefHeight: number;
    height: number;
  }
  const columns: { items: ColumnItem[]; total: number }[] = Array.from({ length: cols }, () => ({
    items: [],
    total: usableGap,
  }));

  for (const note of ordered) {
    const width = Math.min(
      between(note.width, STICKY_NOTE_LIMITS.minWidth, STICKY_NOTE_LIMITS.maxSize),
      colWidth,
    );
    const fullHeight = Math.min(
      between(note.height, STICKY_NOTE_LIMITS.minHeight, STICKY_NOTE_LIMITS.maxSize),
      room.height,
    );
    const prefHeight = note.minimized ? BAR_HEIGHT : fullHeight;
    let best = columns[0] as (typeof columns)[number];
    for (const column of columns) {
      if (column.total < best.total) best = column;
    }
    best.items.push({ note, width, prefHeight, height: prefHeight });
    best.total += prefHeight + usableGap;
  }

  for (const column of columns) {
    if (column.total <= room.height) continue;
    if (mode === "natural") return null;

    const openItems = column.items.filter((item) => !item.note.minimized);
    const minimizedHeight = column.items.filter((item) => item.note.minimized).length * BAR_HEIGHT;
    const available = room.height - usableGap * (column.items.length + 1) - minimizedHeight;
    const minNeeded = openItems.length * STICKY_NOTE_LIMITS.minHeight;

    if (openItems.length > 0 && available >= minNeeded) {
      const extra = available - minNeeded;
      const weights = openItems.map((item) =>
        Math.max(0, item.prefHeight - STICKY_NOTE_LIMITS.minHeight),
      );
      const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
      for (let index = 0; index < openItems.length; index += 1) {
        const item = openItems[index];
        if (!item) continue;
        const share =
          totalWeight > 0
            ? Math.floor((extra * (weights[index] ?? 0)) / totalWeight)
            : Math.floor(extra / openItems.length);
        item.height = STICKY_NOTE_LIMITS.minHeight + share;
      }
      continue;
    }

    if (mode === "shrink") return null;
    for (const item of openItems) {
      item.height = Math.min(item.prefHeight, NEW_SIZE.height);
    }
  }

  const result = new Map<string, Box>();
  for (let colIndex = 0; colIndex < columns.length; colIndex += 1) {
    const column = columns[colIndex];
    if (!column) continue;
    const colX = usableGap + colIndex * (colWidth + usableGap);
    let y = usableGap;
    for (const item of column.items) {
      const boxHeight = item.note.minimized
        ? Math.min(
            between(item.note.height, STICKY_NOTE_LIMITS.minHeight, STICKY_NOTE_LIMITS.maxSize),
            room.height,
          )
        : item.height;
      result.set(item.note.id, {
        x: Math.round(colX),
        y: Math.round(y),
        width: Math.round(item.width),
        height: Math.round(boxHeight),
      });
      y += (item.note.minimized ? BAR_HEIGHT : item.height) + usableGap;
    }
  }
  return result;
}

/**
 * Display boxes for all notes without changing saved positions.
 * Keeps every note at its exact saved box (including deliberate overlap) whenever all notes fit
 * the window; lays them out in non-overlapping columns only when at least one does not fit.
 */
export function layoutNotes(notes: readonly LaidOutNote[], room: Room): Map<string, Box> {
  if (!notes.length) return new Map();
  if (notes.length === 1) {
    const only = notes[0] as LaidOutNote;
    return new Map([[only.id, fit(only, room)]]);
  }
  if (notes.every((note) => fitsAtSaved(note, room))) {
    return new Map(
      notes.map((note) => [
        note.id,
        { x: note.x, y: note.y, width: note.width, height: note.height },
      ]),
    );
  }

  const gap = room.width < 420 ? 12 : 16;
  const ordered = [...notes].sort((a, b) => a.y - b.y || a.x - b.x);
  const maxCols = Math.min(
    ordered.length,
    Math.max(1, Math.floor((room.width - gap) / (STICKY_NOTE_LIMITS.minWidth + gap))),
  );

  for (let cols = 1; cols <= maxCols; cols += 1) {
    const layout = columnLayout(ordered, room, cols, gap, "natural");
    if (layout) return layout;
  }
  for (let cols = maxCols; cols >= 1; cols -= 1) {
    const layout = columnLayout(ordered, room, cols, gap, "shrink");
    if (layout) return layout;
  }
  return (
    columnLayout(ordered, room, maxCols, gap, "scroll") ??
    new Map(notes.map((note) => [note.id, fit(note, room)]))
  );
}

/** At the left, below the last note there while there is room, then in the next column. */
export function placeOfNew(notes: readonly (Box & { minimized?: boolean })[], room: Room): Box {
  const gap = 24;
  for (let x = gap; x + NEW_SIZE.width <= room.width; x += NEW_SIZE.width + gap) {
    const y = notes
      .map((note) => ({ ...fit(note, room), minimized: note.minimized }))
      .filter((box) => box.x < x + NEW_SIZE.width && box.x + box.width > x)
      .reduce(
        (low, box) => Math.max(low, box.y + (box.minimized ? BAR_HEIGHT : box.height) + gap),
        gap,
      );
    if (y + NEW_SIZE.height <= room.height) return { ...NEW_SIZE, x, y };
  }
  const shift = (notes.length % 8) * 28;
  return fit({ ...NEW_SIZE, x: gap + shift, y: gap + shift }, room);
}

/** What an arrow key does to a note; null for any other key. */
export function step(key: string, big: boolean): { x: number; y: number } | null {
  const by = big ? BIG_STEP : STEP;
  if (key === "ArrowLeft") return { x: -by, y: 0 };
  if (key === "ArrowRight") return { x: by, y: 0 };
  if (key === "ArrowUp") return { x: 0, y: -by };
  if (key === "ArrowDown") return { x: 0, y: by };
  return null;
}
