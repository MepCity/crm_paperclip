import { STICKY_NOTE_LIMITS, type StickyNote } from "@crm/core/sticky-notes/model";

export type Box = Pick<StickyNote, "x" | "y" | "width" | "height">;
export interface Room {
  width: number;
  /** Down to the bottom bar. */
  height: number;
}

export const NEW_SIZE = { width: 300, height: 260 } as const;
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

/** Near the upper right corner, each a little beside the one before. */
export function placeOfNew(made: number, room: Room): Box {
  const shift = (made % 8) * 28;
  return fit({ ...NEW_SIZE, x: room.width - NEW_SIZE.width - 24 - shift, y: 80 + shift }, room);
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
