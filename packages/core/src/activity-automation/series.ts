import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import type { OrgTransaction } from "@crm/db/tenancy";
import { and, eq, gt, inArray, type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { expandRecurrence, UnsupportedRecurrenceError } from "../calendar/recurrence";
import {
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  RecordsChangedError,
} from "../errors";
import { type JobHandler, jobKey } from "../jobs";
import { isClosed } from "../masking/model";
import type { FieldValue, ModuleMetadata, RecordData, RecordService } from "../records";
import { activityState } from "../records/activities";
import type {
  StoredCompanion,
  WriteCompanion,
  WriterRights,
  WrittenRecord,
} from "../records/write-observer";
import {
  getOrganizationTimeZone,
  organizationSystemContext,
  systemOrgContext,
  withOrg,
} from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { instantOfWallTime, wallTimeOf } from "../time-zone";
import { type ActivityAutomationDeps, retried, scheduleReminders } from "./reminders";
import { ACTIVITY_SERIES_JOB_KIND, type SeriesInfo } from "./types";
import { activityWallStart, alarmValue, parseAlarm, repeatRule } from "./values";

/** How many later occurrences exist as records at any time. The rest follow as days pass. */
export const UPCOMING_OCCURRENCES = 5;

type Series = typeof schema.activitySeries.$inferSelect;
type Fields = Record<string, FieldValue>;
type SeriesModule = "Tasks" | "Events";

export const isSeriesModule = (module: string): module is SeriesModule =>
  module === "Tasks" || module === "Events";

const clock = (deps: ActivityAutomationDeps) => deps.now?.() ?? new Date();

/** A reminder at a fixed date, expressed as days before the due date so that it can repeat. */
function relativeReminder(fields: Readonly<Fields>, timeZone: string): FieldValue {
  const alarm = parseAlarm(fields.Remind_At);
  const due = fields.Due_Date;
  // In its full form, so that a later one goes off at the same time as this one.
  if (alarm?.trigger.kind === "days") return alarmValue(alarm);
  if (alarm?.trigger.kind !== "at" || typeof due !== "string") return fields.Remind_At ?? null;
  const wall = wallTimeOf(new Date(alarm.trigger.instant), timeZone);
  const days = Math.round(
    (Date.parse(due.slice(0, 10)) - Date.parse(wall.slice(0, 10))) / 86_400_000,
  );
  return alarmValue({
    ...alarm,
    trigger: { kind: "days", days: Math.max(0, days), time: wall.slice(11) },
  });
}

/** Fields a user could type into a new record; dates and state are set per occurrence. */
function templateOf(metadata: ModuleMetadata, fields: Readonly<Fields>, timeZone: string): Fields {
  const template: Fields = {};
  for (const field of metadata.fields) {
    const value = fields[field.apiName];
    if (!field.views.create || field.readOnly || value === null || value === undefined) continue;
    template[field.apiName] = value;
  }
  if (template.Remind_At) template.Remind_At = relativeReminder(fields, timeZone);
  return template;
}

/** Exact, because an all-day meeting ends one second before midnight. */
const durationMs = (from: unknown, to: unknown) =>
  typeof from === "string" && typeof to === "string"
    ? Math.max(0, Date.parse(to) - Date.parse(from))
    : 3_600_000;

/** The fields of the occurrence that starts at `wall`. */
export function occurrenceFields(
  series: Pick<Series, "id" | "recordModule" | "rule" | "startsAtWall" | "template">,
  wall: string,
  timeZone: string,
): Fields {
  const template = series.template as Fields;
  const fields: Fields = {
    ...template,
    Recurring_Activity: { RRULE: series.rule, series: series.id },
  };
  if (series.recordModule === "Tasks") {
    fields.Due_Date = wall.slice(0, 10);
    fields.Status = "Not Started";
    if (template.Remind_At) fields.Remind_At = relativeReminder(fields, timeZone);
    return fields;
  }
  const duration = durationMs(template.Start_DateTime, template.End_DateTime);
  const start =
    template.All_day === true
      ? new Date(`${wall.slice(0, 10)}T00:00:00.000Z`)
      : instantOfWallTime(wall, timeZone);
  fields.Start_DateTime = start.toISOString();
  fields.End_DateTime = new Date(start.getTime() + duration).toISOString();
  return fields;
}

const occurrenceOf = async (tx: Transaction, orgId: string, module: string, recordId: string) =>
  (
    await tx
      .select({ occurrence: schema.activityOccurrences, series: schema.activitySeries })
      .from(schema.activityOccurrences)
      .innerJoin(
        schema.activitySeries,
        and(
          eq(schema.activitySeries.organizationId, schema.activityOccurrences.organizationId),
          eq(schema.activitySeries.id, schema.activityOccurrences.seriesId),
        ),
      )
      .where(
        and(
          eq(schema.activityOccurrences.organizationId, orgId),
          eq(schema.activityOccurrences.recordModule, module),
          eq(schema.activityOccurrences.recordId, recordId),
        ),
      )
  )[0];

/** Which of these records already belong to a series. */
export async function knownOccurrences(
  orgId: string,
  module: SeriesModule,
  recordIds: readonly string[],
): Promise<Set<string>> {
  const rows = await withOrg(systemOrgContext(orgId), (tx) =>
    tx
      .select({ id: schema.activityOccurrences.recordId })
      .from(schema.activityOccurrences)
      .where(
        and(
          eq(schema.activityOccurrences.organizationId, orgId),
          eq(schema.activityOccurrences.recordModule, module),
          inArray(schema.activityOccurrences.recordId, [...recordIds]),
        ),
      ),
  );
  return new Set(rows.map((row) => row.id));
}

const enqueueSeries = (
  deps: ActivityAutomationDeps,
  orgId: string,
  seriesId: string,
  key: string,
  runAt: Date,
) =>
  deps.jobQueue.enqueue(
    { organizationId: orgId },
    {
      kind: ACTIVITY_SERIES_JOB_KIND,
      payloadVersion: 1,
      payload: { seriesId },
      idempotencyKey: jobKey("series", seriesId, key),
      runAt: runAt.getTime(),
    },
  );

async function anyExists(
  records: RecordService,
  rows: readonly { recordModule: string; recordId: string }[],
): Promise<boolean> {
  for (const row of rows) {
    try {
      await records.get(row.recordModule, row.recordId);
      return true;
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }
  return false;
}

interface SeriesStep {
  change: SQL;
  /** Takes the change back when the write it belongs to is refused after it was stored. */
  undo: SQL;
  /** The change counts only when it finds what it was worked out from. */
  must?: true;
}
/** Somebody was faster: the write starts again from what is stored now. */
const checked = ({ must }: SeriesStep, rows: number | null) => {
  if (must && rows !== 1) throw new RecordsChangedError();
};
/** Changes of series that are stored with records: in their transaction, or alone in memory. */
function storedSteps(orgId: string, steps: readonly SeriesStep[]): StoredCompanion {
  const run = (tx: OrgTransaction, change: SQL) => {
    const { sql: text, params } = new PgDialect().sqlToQuery(change);
    return tx.query(text, params);
  };
  return {
    async alongside(tx) {
      for (const step of steps) checked(step, (await run(tx, step.change)).rowCount);
    },
    async undo(tx) {
      for (const { undo } of [...steps].reverse()) await run(tx, undo);
    },
    alone: (undone = false) =>
      withOrg(systemOrgContext(orgId), async (tx) => {
        if (undone) for (const { undo } of [...steps].reverse()) await tx.execute(undo);
        else for (const step of steps) checked(step, (await tx.execute(step.change)).rowCount);
      }),
  };
}
/** Stores a change of a series with the records of the running unit. */
async function storeWithRecords(
  records: RecordService,
  orgId: string,
  steps: readonly SeriesStep[],
) {
  const stored = storedSteps(orgId, steps);
  if (!records.storeWithUnit?.(stored.alongside, stored.undo)) await stored.alone();
}

/** That the series is still the one that was read. */
const sameSeries = (series: Series) =>
  sql`organization_id = ${series.organizationId}::uuid AND id = ${series.id}::uuid
    AND status = ${series.status} AND rule = ${series.rule}
    AND starts_at_wall = ${series.startsAtWall}
    AND template = ${JSON.stringify(series.template)}::jsonb`;

class SeriesChanged extends Error {
  constructor() {
    super("The series changed while its occurrences were made.");
  }
}

/** Names a record as an occurrence, as long as the series is the one the record was made from. */
const occurrenceRow = (series: Series, wall: string, recordId: string, now: Date) =>
  new PgDialect().sqlToQuery(sql`
    WITH current AS (SELECT 1 FROM activity_series WHERE ${sameSeries(series)} FOR SHARE),
    made AS (
      INSERT INTO activity_occurrences
        (organization_id, id, series_id, record_module, occurs_at_wall, record_id, created_at)
      SELECT ${series.organizationId}::uuid, ${randomUUID()}::uuid, ${series.id}::uuid,
        ${series.recordModule}, ${wall}, ${recordId}, ${now.toISOString()}::timestamptz FROM current
      ON CONFLICT DO NOTHING)
    SELECT 1 FROM current`);

/**
 * Makes the missing upcoming occurrences and queues itself for when the first of them passes.
 * Occurrences missed during downtime are not made afterwards.
 */
export async function topUpSeries(
  deps: ActivityAutomationDeps,
  orgId: string,
  seriesId: string,
): Promise<number> {
  try {
    return await makeUpcoming(deps, orgId, seriesId);
  } catch (error) {
    if (!(error instanceof SeriesChanged)) throw error;
    return makeUpcoming(deps, orgId, seriesId);
  }
}
async function makeUpcoming(
  deps: ActivityAutomationDeps,
  orgId: string,
  seriesId: string,
): Promise<number> {
  const ctx = await organizationSystemContext(orgId);
  const timeZone = await getOrganizationTimeZone(orgId);
  const own = and(
    eq(schema.activitySeries.organizationId, orgId),
    eq(schema.activitySeries.id, seriesId),
  );
  const now = clock(deps);
  const stop = (status: "failed" | "ended") =>
    withOrg(ctx, (tx) =>
      tx
        .update(schema.activitySeries)
        .set({ status, updatedAt: now })
        .where(and(own, eq(schema.activitySeries.status, "active"))),
    );
  const { series, existing } = await withOrg(ctx, async (tx) => ({
    series: (await tx.select().from(schema.activitySeries).where(own))[0],
    existing: await tx
      .select()
      .from(schema.activityOccurrences)
      .where(
        and(
          eq(schema.activityOccurrences.organizationId, orgId),
          eq(schema.activityOccurrences.seriesId, seriesId),
        ),
      ),
  }));
  if (series?.status !== "active") return 0;
  /** From where on dates are made at a moment: a task is due the whole day. */
  const fromAt = (moment: Date) => {
    const wall = wallTimeOf(moment, timeZone);
    return series.recordModule === "Tasks" ? `${wall.slice(0, 10)}T00:00` : wall;
  };
  const from = fromAt(now);
  // So many dates are always made ahead: with fewer of them the last one had been made.
  const madeLast = fromAt(new Date(Math.max(0, ...existing.map((row) => +row.createdAt))));
  const ahead = existing.filter((row) => row.occursAtWall > madeLast).length;
  let upcoming: string[];
  try {
    upcoming = expandRecurrence({
      rrule: series.rule,
      start: series.startsAtWall,
      windowStart: from > series.startsAtWall ? from : series.startsAtWall,
      windowEnd: `${Number(from.slice(0, 4)) + 60}-01-01T00:00`,
      storedOccurrences: existing.map((row) => row.occursAtWall),
      older: !series.clampsShortMonths,
      ended: ahead < UPCOMING_OCCURRENCES,
      missed: (wall) =>
        !existing.some((row) => row.occursAtWall > wall && fromAt(row.createdAt) <= wall),
      // The first occurrence is the user's own record; it does not count as a later one.
      maxOccurrences: UPCOMING_OCCURRENCES + 1,
    }).slice(0, from > series.startsAtWall ? UPCOMING_OCCURRENCES : UPCOMING_OCCURRENCES + 1);
  } catch (error) {
    if (!(error instanceof UnsupportedRecurrenceError)) throw error;
    await stop("failed");
    return 0;
  }
  const records = deps.recordServiceFor(ctx);
  // Someone who deleted every occurrence, one by one or from a list, wants no new ones.
  if (!(await anyExists(records, existing))) {
    await stop("ended");
    return 0;
  }
  // One a day at most, so a series whose time of day has changed makes no day twice.
  const made = new Set(existing.map((row) => row.occursAtWall.slice(0, 10)));
  let created = 0;
  for (const wall of upcoming) {
    if (made.has(wall.slice(0, 10))) continue;
    // The series is not locked meanwhile: a write that ends it may be waiting with the records.
    // The record is stored together with its row, while the series is the one it was made from.
    const record = await records.create(
      series.recordModule,
      occurrenceFields(series, wall, timeZone),
      // The key makes a replay find the same record.
      {
        idempotencyKey: jobKey("series", seriesId, wall),
        async alongside(tx, id) {
          const { sql: text, params } = occurrenceRow(series, wall, id, now);
          if ((await tx.query(text, params)).rowCount !== 1) throw new SeriesChanged();
        },
      },
    );
    // Where records are only kept in memory, and for a record that an older version left alone.
    await withOrg(ctx, (tx) =>
      tx
        .insert(schema.activityOccurrences)
        .values({
          organizationId: orgId,
          seriesId,
          recordModule: series.recordModule,
          occursAtWall: wall,
          recordId: record.id,
          createdAt: now,
        })
        .onConflictDoNothing(),
    );
    await scheduleReminders(deps, orgId, series.recordModule, record, now);
    created++;
  }
  const first = upcoming[0];
  if (first) {
    const passed =
      series.recordModule === "Tasks"
        ? new Date(Date.parse(`${first}:00Z`) + 86_400_000).toISOString().slice(0, 16)
        : new Date(Date.parse(`${first}:00Z`) + 60_000).toISOString().slice(0, 16);
    await enqueueSeries(deps, orgId, seriesId, first, instantOfWallTime(passed, timeZone));
  }
  return created;
}

/** Records of later occurrences, oldest first. */
async function laterOccurrences(tx: Transaction, orgId: string, seriesId: string, wall: string) {
  return tx
    .select()
    .from(schema.activityOccurrences)
    .where(
      and(
        eq(schema.activityOccurrences.organizationId, orgId),
        eq(schema.activityOccurrences.seriesId, seriesId),
        gt(schema.activityOccurrences.occursAtWall, wall),
      ),
    )
    .orderBy(schema.activityOccurrences.occursAtWall);
}

/** The later occurrences that still exist and are open. */
async function openLater(
  deps: ActivityAutomationDeps,
  tx: Transaction,
  orgId: string,
  seriesId: string,
  wall: string,
): Promise<RecordData[]> {
  const records = deps.recordServiceFor(await organizationSystemContext(orgId));
  const timeZone = await getOrganizationTimeZone(orgId);
  const open: RecordData[] = [];
  for (const row of await laterOccurrences(tx, orgId, seriesId, wall)) {
    try {
      const record = await records.get(row.recordModule, row.recordId);
      if (activityState(row.recordModule, record, clock(deps), timeZone) === "open")
        open.push(record);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }
  return open;
}

/** Refusals of one later occurrence, told without naming it: the person may not even see it. */
const REFUSED = new Set([
  ...["forbidden", "permission_denied", "field_forbidden", "not_found"],
  ...["record_locked", "record_locked_for_approval"],
]);
async function withRightsOnLater<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isAppError(error) || !REFUSED.has(error.code)) throw error;
    throw new ForbiddenError(
      errorText(
        "seriesNotAllowed",
        "Nothing was done to this series: at least one of its records is locked, or you may not change or delete it.",
      ),
      "permission_denied",
    );
  }
}

/** The rule by which a record asks for later ones: without a date there is nothing to repeat. */
function askedRule(module: string, fields: Readonly<Fields>): string | null {
  const rule = repeatRule(fields.Recurring_Activity);
  return rule && activityWallStart(module, fields, "UTC") ? rule : null;
}

/** Whether a write starts, changes or ends a series; anything else leaves its series alone. */
export function changesSeries({ module, kind, record, previous }: WrittenRecord): boolean {
  if (!isSeriesModule(module)) return false;
  const asked = askedRule(module, record.fields);
  if (kind === "create") return asked !== null;
  const before = previous?.fields ?? {};
  return (
    repeatRule(record.fields.Recurring_Activity) !== repeatRule(before.Recurring_Activity) ||
    (asked !== null && askedRule(module, before) === null)
  );
}

type Found = NonNullable<Awaited<ReturnType<typeof occurrenceOf>>>;
const seriesRow = ({ organizationId, id }: Pick<Series, "organizationId" | "id">) =>
  sql`organization_id = ${organizationId}::uuid AND id = ${id}::uuid`;

const changedAt = ({ updatedAt }: Series) =>
  sql`updated_at = ${updatedAt.toISOString()}::timestamptz`;

/** Ends an active series; undone, it is active again. */
const endOf = (series: Series, now: Date): SeriesStep => ({
  change: sql`UPDATE activity_series SET status = 'ended',
    updated_at = ${now.toISOString()}::timestamptz
    WHERE ${seriesRow(series)} AND status = 'active'`,
  undo:
    series.status === "active"
      ? sql`UPDATE activity_series SET status = 'active', ${changedAt(series)}
          WHERE ${seriesRow(series)}
          AND status = 'ended'`
      : sql`SELECT 1`,
});

/** Takes a record out of its series, which ends. */
const leaveOf = ({ series, occurrence }: Found, now: Date): SeriesStep[] => [
  endOf(series, now),
  {
    change: sql`DELETE FROM activity_occurrences WHERE ${seriesRow(occurrence)}`,
    undo: sql`INSERT INTO activity_occurrences
      (organization_id, id, series_id, record_module, occurs_at_wall, record_id, created_at)
      VALUES (${occurrence.organizationId}::uuid, ${occurrence.id}::uuid,
        ${occurrence.seriesId}::uuid, ${occurrence.recordModule}, ${occurrence.occursAtWall},
        ${occurrence.recordId}, ${occurrence.createdAt.toISOString()}::timestamptz)
      ON CONFLICT DO NOTHING`,
  },
];

/** What starts a series at a record that is in none; nothing for one that asks for none. */
function startOf(
  orgId: string,
  module: SeriesModule,
  record: RecordData,
  { metadata, timeZone, now }: { metadata: ModuleMetadata; timeZone: string; now: Date },
): SeriesStep[] {
  const rule = askedRule(module, record.fields);
  const wall = activityWallStart(module, record.fields, timeZone);
  if (!rule || !wall) return [];
  const own = { organizationId: orgId, id: randomUUID() };
  const at = now.toISOString();
  return [
    {
      change: sql`INSERT INTO activity_series
        (organization_id, id, record_module, rule, clamps_short_months, starts_at_wall, template,
          created_at, updated_at)
        VALUES (${orgId}::uuid, ${own.id}::uuid, ${module}, ${rule}, true, ${wall},
          ${JSON.stringify(templateOf(metadata, record.fields, timeZone))}::jsonb,
          ${at}::timestamptz, ${at}::timestamptz)`,
      undo: sql`DELETE FROM activity_series WHERE ${seriesRow(own)}`,
    },
    {
      change: sql`INSERT INTO activity_occurrences
        (organization_id, id, series_id, record_module, occurs_at_wall, record_id, created_at)
        VALUES (${orgId}::uuid, ${randomUUID()}::uuid, ${own.id}::uuid, ${module}, ${wall},
          ${record.id}, ${at}::timestamptz)
        ON CONFLICT DO NOTHING`,
      undo: sql`SELECT 1`,
      must: true,
    },
  ];
}

/**
 * What a write does to series besides its record. A new rule, or a date for a rule that waited for
 * one, starts a series; a changed rule ends the old one and removes its open later occurrences.
 * All of it needs the rights of the person who writes and is stored with the record. This is the
 * only place where a write starts or ends a series: nothing that runs after it does.
 */
export async function seriesCompanion(
  deps: ActivityAutomationDeps,
  orgId: string,
  events: readonly WrittenRecord[],
  rights: WriterRights,
): Promise<WriteCompanion> {
  const remove: { module: string; ids: string[] }[] = [];
  const left = new Map<string, Found | "same">();
  const keyOf = ({ module, record }: WrittenRecord) => `${module}:${record.id}`;
  const system = deps.recordServiceFor(await organizationSystemContext(orgId));
  const modules = new Map<string, ModuleMetadata>();
  const now = clock(deps);
  const timeZone = await getOrganizationTimeZone(orgId);
  for (const event of events) {
    const { module, record, kind } = event;
    if (!modules.has(module)) modules.set(module, await system.getModule(module));
    const { found, later } = await withOrg(systemOrgContext(orgId), async (tx) => {
      const found =
        kind === "create" ? undefined : await occurrenceOf(tx, orgId, module, record.id);
      const stays = found?.series.rule === repeatRule(record.fields.Recurring_Activity);
      const later =
        found?.series.status === "active" && !stays
          ? await openLater(deps, tx, orgId, found.series.id, found.occurrence.occursAtWall)
          : [];
      if (found) left.set(keyOf(event), stays ? "same" : found);
      return { found: stays ? undefined : found, later };
    });
    const ids = later.map(({ id }) => id);
    await withRightsOnLater(async () => {
      await rights.assertDeletable(module, ids);
      if (askedRule(module, record.fields) && left.get(keyOf(event)) !== "same")
        await rights.assertCreatable(module);
    });
    if (found) remove.push({ module, ids });
  }
  return {
    remove,
    store: (written) =>
      storedSteps(
        orgId,
        written.flatMap((event) => {
          const { module, record } = event;
          const metadata = modules.get(module);
          const found = left.get(keyOf(event));
          if (!metadata || !isSeriesModule(module) || found === "same") return [];
          return [
            ...(found ? leaveOf(found, now) : []),
            ...startOf(orgId, module, record, { metadata, timeZone, now }),
          ];
        }),
      ),
  };
}

/**
 * After a write: has the later ones made of a series that began with this record. It reads what is
 * stored now, so work that comes late or twice starts nothing.
 */
export async function followSeries(
  deps: ActivityAutomationDeps,
  orgId: string,
  module: SeriesModule,
  recordId: string,
): Promise<void> {
  const found = await withOrg(systemOrgContext(orgId), (tx) =>
    occurrenceOf(tx, orgId, module, recordId),
  );
  if (found?.series.status !== "active") return;
  if (found.series.startsAtWall !== found.occurrence.occursAtWall) return;
  await enqueueSeries(deps, orgId, found.series.id, "start", clock(deps));
}

/**
 * Starts the series of a record that no write path saw, such as demo data or records of an older
 * version, if the record still asks for one and never had any.
 */
export async function startMissedSeries(
  deps: ActivityAutomationDeps,
  orgId: string,
  module: SeriesModule,
  recordId: string,
): Promise<void> {
  const records = deps.recordServiceFor(await organizationSystemContext(orgId));
  const metadata = await records.getModule(module);
  const timeZone = await getOrganizationTimeZone(orgId);
  const work = async () => {
    const record = await records.get(module, recordId).catch((error: unknown) => {
      if (error instanceof NotFoundError) return null;
      throw error;
    });
    if (!record || (await knownOccurrences(orgId, module, [recordId])).size) return;
    const steps = startOf(orgId, module, record, { metadata, timeZone, now: clock(deps) });
    if (steps.length) await storeWithRecords(records, orgId, steps);
  };
  await (records.atomically ? records.atomically(work) : work());
  await followSeries(deps, orgId, module, recordId);
}

/** Has the later ones made of series whose first job was lost, or that an import started. */
export async function followNewSeries(deps: ActivityAutomationDeps, orgId: string): Promise<void> {
  const rows = await withOrg(systemOrgContext(orgId), (tx) =>
    tx
      .select({ id: schema.activitySeries.id })
      .from(schema.activitySeries)
      .innerJoin(
        schema.activityOccurrences,
        and(
          eq(schema.activityOccurrences.organizationId, schema.activitySeries.organizationId),
          eq(schema.activityOccurrences.seriesId, schema.activitySeries.id),
        ),
      )
      .where(
        and(
          eq(schema.activitySeries.organizationId, orgId),
          eq(schema.activitySeries.status, "active"),
        ),
      )
      .groupBy(schema.activitySeries.id)
      .having(sql`count(*) = 1`),
  );
  for (const { id } of rows) await enqueueSeries(deps, orgId, id, "start", clock(deps));
}

export async function seriesInfo(
  deps: ActivityAutomationDeps,
  orgId: string,
  module: string,
  recordId: string,
): Promise<SeriesInfo | null> {
  if (!isSeriesModule(module)) return null;
  return withOrg(systemOrgContext(orgId), async (tx) => {
    const found = await occurrenceOf(tx, orgId, module, recordId);
    if (found?.series.status !== "active") return null;
    const later = await openLater(deps, tx, orgId, found.series.id, found.occurrence.occursAtWall);
    return { seriesId: found.series.id, rule: found.series.rule, upcoming: later.length };
  });
}

/** Set per occurrence, so an edit of one never reaches the others. */
const OWN_FIELDS = new Set([
  "Due_Date",
  "Status",
  "Start_DateTime",
  "End_DateTime",
  "Recurring_Activity",
]);

/**
 * Copies the named fields of an occurrence to the later ones and to those still to be made.
 * `records` acts as the user, so their rights apply to every record. A meeting's new time of day
 * and length are copied, never its day.
 */
export async function applyToUpcoming(
  deps: ActivityAutomationDeps,
  orgId: string,
  records: RecordService,
  module: string,
  recordId: string,
  fieldNames: readonly string[],
): Promise<number> {
  // Records and template are stored in one transaction. When somebody else changed one of them
  // meanwhile, all of it starts again from what is stored then.
  const work = async () => {
    const record = await records.get(module, recordId);
    // The person may see less of it: what is made of the template later needs the values themselves.
    const system = deps.recordServiceFor(await organizationSystemContext(orgId));
    const stored = await system.get(module, recordId);
    const metadata = await records.getModule(module);
    const writable = new Set(
      metadata.fields
        // Somebody who only sees the mask of a value has nothing of it to pass on.
        .filter((field) => field.views.edit && !field.readOnly && !isClosed(field))
        .map((f) => f.apiName),
    );
    const names = fieldNames.filter((name) => writable.has(name) && !OWN_FIELDS.has(name));
    const moved =
      module === "Events" &&
      fieldNames.some(
        (name) =>
          ["Start_DateTime", "End_DateTime", "All_day"].includes(name) && writable.has(name),
      );
    const timeZone = await getOrganizationTimeZone(orgId);
    const copied = (fields: Readonly<Fields>): Fields =>
      Object.fromEntries(
        names.map((name) => [
          name,
          name === "Remind_At" && module === "Tasks"
            ? relativeReminder(fields, timeZone)
            : (fields[name] ?? null),
        ]),
      );
    // Written as the person, who gives back what they were shown of a value.
    const changes = copied(record.fields);
    const time = activityWallStart(module, stored.fields, timeZone)?.slice(10) ?? "T00:00";
    const times: Fields = moved
      ? Object.fromEntries(
          ["Start_DateTime", "End_DateTime", "All_day"].map((name) => [
            name,
            stored.fields[name] ?? null,
          ]),
        )
      : {};
    const { series, later } = await withOrg(systemOrgContext(orgId), async (tx) => {
      const found = await occurrenceOf(tx, orgId, module, recordId);
      if (found?.series.status !== "active") throw new NotFoundError("Series not found");
      const { series, occurrence } = found;
      return {
        series,
        later: await openLater(deps, tx, orgId, series.id, occurrence.occursAtWall),
      };
    });
    const template: Fields = {
      ...(series.template as Fields),
      ...copied(stored.fields),
      ...times,
    };
    const change = async (item: RecordData) => {
      const wall = activityWallStart(module, item.fields, timeZone);
      const own =
        moved && wall
          ? occurrenceFields({ ...series, template }, `${wall.slice(0, 10)}${time}`, timeZone)
          : null;
      await records.update(module, item.id, {
        ...changes,
        ...(own
          ? {
              All_day: template.All_day ?? false,
              Start_DateTime: own.Start_DateTime as FieldValue,
              End_DateTime: own.End_DateTime as FieldValue,
            }
          : {}),
      });
    };
    await withRightsOnLater(async () => {
      for (const item of later) await change(item);
    });
    const kept = Object.entries(template).filter(([, value]) => value !== null);
    const start = moved ? `${series.startsAtWall.slice(0, 10)}${time}` : series.startsAtWall;
    await storeWithRecords(records, orgId, [
      {
        change: sql`UPDATE activity_series
            SET template = ${JSON.stringify(Object.fromEntries(kept))}::jsonb,
              starts_at_wall = ${start}, updated_at = ${clock(deps).toISOString()}::timestamptz
            WHERE ${sameSeries(series)}`,
        undo: sql`UPDATE activity_series SET template = ${JSON.stringify(series.template)}::jsonb,
            starts_at_wall = ${series.startsAtWall}, ${changedAt(series)}
            WHERE ${seriesRow(series)}`,
        must: true,
      },
    ]);
    return later.length;
  };
  return records.atomically ? records.atomically(work) : work();
}

/** Deletes an occurrence and every open later one as the user, and ends the series. */
export async function deleteFromHere(
  deps: ActivityAutomationDeps,
  orgId: string,
  records: RecordService,
  module: string,
  recordId: string,
): Promise<number> {
  await records.get(module, recordId);
  const work = async () => {
    const { series, ids } = await withOrg(systemOrgContext(orgId), async (tx) => {
      const found = await occurrenceOf(tx, orgId, module, recordId);
      if (found?.series.status !== "active") throw new NotFoundError("Series not found");
      const { series, occurrence } = found;
      const later = await openLater(deps, tx, orgId, series.id, occurrence.occursAtWall);
      return { series, ids: [recordId, ...later.map(({ id }) => id)] };
    });
    // One by one: the user removes a series here, which is not the mass-delete tool.
    await withRightsOnLater(async () => {
      for (const id of ids) await records.delete(module, [id]);
    });
    await storeWithRecords(records, orgId, [{ ...endOf(series, clock(deps)), must: true }]);
    return ids.length;
  };
  return records.atomically ? records.atomically(work) : work();
}

export function createSeriesHandler(deps: ActivityAutomationDeps): JobHandler {
  return {
    kind: ACTIVITY_SERIES_JOB_KIND,
    version: 1,
    isCurrent: async () => true,
    async run(context) {
      await context.checkpoint();
      const { seriesId } = context.job.payload;
      if (seriesId) await retried(() => topUpSeries(deps, context.organizationId, seriesId));
    },
    async onFailed(job) {
      const { seriesId } = job.payload;
      if (!seriesId) return;
      await withOrg(systemOrgContext(job.organizationId), (tx) =>
        tx
          .update(schema.activitySeries)
          .set({ status: "failed" })
          .where(
            and(
              eq(schema.activitySeries.organizationId, job.organizationId),
              eq(schema.activitySeries.id, seriesId),
              eq(schema.activitySeries.status, "active"),
            ),
          ),
      );
    },
  };
}
