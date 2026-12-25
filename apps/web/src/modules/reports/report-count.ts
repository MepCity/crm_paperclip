import type { ReportResult } from "./port";

type Counted = { primaryCount?: number | undefined } & ({ count: number } | { rowCount: number });

/** A chain can produce several detail rows for the same primary record. */
export function countToShow(result: Counted | null | undefined): number {
  if (!result) return 0;
  return result.primaryCount ?? ("rowCount" in result ? result.rowCount : result.count);
}

export const showsJoinedRows = (result: Pick<ReportResult, "relations" | "primaryCount">) =>
  result.relations.length > 0 && result.primaryCount === undefined;

export function reportRowCount(result: Counted | null | undefined): number {
  if (!result) return 0;
  return "rowCount" in result ? result.rowCount : result.count;
}
