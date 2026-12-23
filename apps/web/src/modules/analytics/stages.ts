import type { DashboardStages } from "@crm/core/dashboards/types";
import type { FieldChanges } from "@crm/core/records/field-changes";

const DAY_MS = 86_400_000;

/** One stay of a record in a stage; a record that comes back has several. */
export interface StageVisit {
  record: string;
  stage: string | null;
  entered: string;
  /** Null while the record is still there. */
  left: string | null;
  next: string | null;
}
/** In a stage: gone in time, gone late, still in time, still there although late. */
export type StageKind = "moved" | "delayed" | "waiting" | "stalled";
export const STAGE_KINDS: readonly StageKind[] = ["moved", "delayed", "waiting", "stalled"];

export interface StageRow {
  stage: string;
  total: number;
  counts: Readonly<Record<StageKind, number>>;
  /** Went to a later stage or to a winning one. */
  forward: number;
  /** Went straight from here to a winning or losing stage. */
  won: number;
  lost: number;
}
export interface StageSummary {
  rows: readonly StageRow[];
  /** Waiting or stalled in a value that is empty or no longer offered. */
  outside: number;
  records: number;
  /** Records that stand in a winning or losing stage now. */
  won: number;
  lost: number;
  /** Records whose time before the first known change is not recorded. */
  incomplete: number;
}

const stageOf = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

export function stageVisits(
  record: { id: string; stage: string | null; created: string },
  known: FieldChanges | undefined,
): StageVisit[] {
  const changes = known?.changes ?? [];
  const visits: StageVisit[] = [];
  let stage = changes.length ? stageOf(changes[0]?.old) : record.stage;
  let entered = record.created;
  for (const change of changes) {
    const next = stageOf(change.new);
    visits.push({ record: record.id, stage, entered, left: change.at, next });
    stage = next;
    entered = change.at;
  }
  visits.push({ record: record.id, stage, entered, left: null, next: null });
  return visits;
}

export const visitDays = (visit: StageVisit, now: Date) =>
  Math.max(0, (visit.left ? Date.parse(visit.left) : now.getTime()) - Date.parse(visit.entered)) /
  DAY_MS;

export function kindOf(visit: StageVisit, spec: DashboardStages, now: Date): StageKind {
  const limit = (visit.stage !== null && spec.eachDays?.[visit.stage]) || spec.days;
  const late = visitDays(visit, now) > limit;
  return visit.left ? (late ? "delayed" : "moved") : late ? "stalled" : "waiting";
}

/** What a chart element of the stage component stands for. */
export function matchesStage(
  visit: StageVisit,
  part: string | undefined,
  spec: DashboardStages,
  now: Date,
): boolean {
  if (part === undefined) return true;
  if (part === "won") return visit.next !== null && spec.won.includes(visit.next);
  if (part === "lost") return visit.next !== null && spec.lost.includes(visit.next);
  return kindOf(visit, spec, now) === part;
}

export function summarizeStages(
  records: readonly { visits: readonly StageVisit[]; complete: boolean }[],
  /** Every value the picklist offers, in its order. */
  offered: readonly string[],
  spec: DashboardStages,
  now: Date,
): StageSummary {
  const targets = new Set([...spec.won, ...spec.lost]);
  const steps = offered.filter((value) => !targets.has(value));
  const place = new Map(steps.map((value, index) => [value, index]));
  const rows = steps.map((stage) => ({
    stage,
    total: 0,
    counts: { moved: 0, delayed: 0, waiting: 0, stalled: 0 },
    forward: 0,
    won: 0,
    lost: 0,
  }));
  const summary = { outside: 0, records: records.length, won: 0, lost: 0, incomplete: 0 };
  for (const { visits, complete } of records) {
    if (!complete) summary.incomplete += 1;
    const current = visits.at(-1)?.stage ?? null;
    if (current !== null && spec.won.includes(current)) summary.won += 1;
    if (current !== null && spec.lost.includes(current)) summary.lost += 1;
    for (const visit of visits) {
      const index = visit.stage === null ? undefined : place.get(visit.stage);
      const row = index === undefined ? undefined : rows[index];
      if (!row || index === undefined) {
        // The end of a way is no step of it.
        if (!visit.left && !(visit.stage !== null && targets.has(visit.stage)))
          summary.outside += 1;
        continue;
      }
      row.total += 1;
      row.counts[kindOf(visit, spec, now)] += 1;
      if (visit.next === null) continue;
      const won = spec.won.includes(visit.next);
      if (won) row.won += 1;
      if (spec.lost.includes(visit.next)) row.lost += 1;
      if (won || (place.get(visit.next) ?? -1) > index) row.forward += 1;
    }
  }
  return { ...summary, rows };
}
