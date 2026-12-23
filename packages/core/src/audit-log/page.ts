import { ValidationError } from "../errors";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** Position in a list ordered by time and then id, newest first. */
export interface Position {
  at: string;
  id: string;
}

export const pageLimit = (limit: number | undefined) =>
  Math.min(Math.max(Math.trunc(limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, 1), MAX_LIMIT);

export function decodeCursor(cursor: string | null | undefined): Position | null {
  if (!cursor) return null;
  const [at = "", id = ""] = cursor.split("|");
  if (!id || id.length > 200 || Number.isNaN(Date.parse(at)))
    throw new ValidationError({ cursor: ["The page is not valid."] });
  return { at: new Date(at).toISOString(), id };
}

/** Negative when `a` is shown before `b`. */
export function newestFirst(a: Position, b: Position): number {
  if (a.at !== b.at) return a.at > b.at ? -1 : 1;
  return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
}

/** Cuts `limit + 1` or more ordered rows to one page. */
export function toPage<T extends { id: string; occurredAt: string }>(rows: T[], limit: number) {
  const entries = rows.slice(0, limit);
  const last = entries.at(-1);
  return {
    entries,
    next: rows.length > limit && last ? `${last.occurredAt}|${last.id}` : null,
  };
}
