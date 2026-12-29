import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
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
import type { WriteCompanion, WriterRights, WrittenRecord } from "../records/write-observer";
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

async function startSeries(
  tx: Transaction,
  deps: ActivityAutomationDeps,
  orgId: string,
  module: SeriesModule,
  record: RecordData,
  rule: string,
): Promise<void> {
  const timeZone = await getOrganizationTimeZone(orgId);
  const wall = activityWallStart(module, record.fields, timeZone);
  // Without a date there is nothing to repeat; the form asks for it, imports may lack it.
  if (!wall) return;
  const records = deps.recordServiceFor(await organizationSystemContext(orgId));
  const [series] = await tx
    .insert(schema.activitySeries)
    .values({
      organizationId: orgId,
      recordModule: module,
      rule,
      clampsShortMonths: true,
      startsAtWall: wall,
      template: templateOf(await records.getModule(module), record.fields, timeZone),
    })
    .returning();
  if (!series) return;
  await tx.insert(schema.activityOccurrences).values({
    organizationId: orgId,
    seriesId: series.id,
    recordModule: module,
    occursAtWall: wall,
    recordId: record.id,
  });
  await enqueueSeries(deps, orgId, series.id, "start", clock(deps));
}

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

/**
 * Stores a change of a series with the records of the running unit, in one transaction. Where
 * records are only kept in memory it is stored at the end of the unit, before anybody sees them.
 */
async function storeWithRecords(records: RecordService, orgId: string, change: SQL) {
  const query = new PgDialect().sqlToQuery(change);
  const check = (rows: number | null) => {
    // Somebody was faster: the unit starts again from what is stored now.
    if (rows !== 1) throw new RecordsChangedError();
  };
  if (
    records.storeWithUnit?.(async (tx) => check((await tx.query(query.sql, query.params)).rowCount))
  )
    return;
  check((await withOrg(systemOrgContext(orgId), (tx) => tx.execute(change))).rowCount);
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

/** Whether a write turns Repeat off or changes its rule. */
export const changesRule = ({ module, kind, record, previous }: WrittenRecord): boolean =>
  kind === "edit" &&
  isSeriesModule(module) &&
  repeatRule(record.fields.Recurring_Activity) !== repeatRule(previous?.fields.Recurring_Activity);

const endOf = (series: Series, now: Date) => sql`UPDATE activity_series
  SET status = 'ended', updated_at = ${now.toISOString()}::timestamptz
  WHERE organization_id = ${series.organizationId}::uuid AND id = ${series.id}::uuid
    AND status = 'active'`;

/**
 * A changed repeat rule removes the open later occurrences; the background makes new ones. Both
 * need the rights of whoever changes the rule. The old series ends in the same transaction, so
 * that nothing is made from it any more.
 */
export async function seriesCompanion(
  deps: ActivityAutomationDeps,
  orgId: string,
  events: readonly WrittenRecord[],
  rights: WriterRights,
): Promise<WriteCompanion> {
  const remove: { module: string; ids: string[] }[] = [];
  const changes: SQL[] = [];
  for (const { module, record } of events) {
    const rule = repeatRule(record.fields.Recurring_Activity);
    const { found, later } = await withOrg(systemOrgContext(orgId), async (tx) => {
      const found = await occurrenceOf(tx, orgId, module, record.id);
      if (found?.series.rule === rule) return { found: undefined, later: [] };
      const later =
        found?.series.status === "active"
          ? await openLater(deps, tx, orgId, found.series.id, found.occurrence.occursAtWall)
          : [];
      return { found, later };
    });
    const ids = later.map(({ id }) => id);
    await withRightsOnLater(async () => {
      await rights.assertDeletable(module, ids);
      if (rule) await rights.assertCreatable(module);
    });
    if (!found) continue;
    remove.push({ module, ids });
    changes.push(
      endOf(found.series, clock(deps)),
      sql`DELETE FROM activity_occurrences WHERE organization_id = ${orgId}::uuid
        AND id = ${found.occurrence.id}::uuid`,
    );
  }
  return {
    remove,
    async alongside(tx) {
      for (const change of changes) {
        const { sql: text, params } = new PgDialect().sqlToQuery(change);
        await tx.query(text, params);
      }
    },
  };
}

/**
 * Follows a saved activity: starts its series, or ends the one it left. What had to go with the
 * old one went with the write; nothing is removed here, where nobody's rights are known.
 */
export async function syncSeries(
  deps: ActivityAutomationDeps,
  orgId: string,
  module: SeriesModule,
  record: RecordData,
  kind: "create" | "edit",
): Promise<void> {
  const rule = repeatRule(record.fields.Recurring_Activity);
  if (!rule && kind === "create") return;
  await withOrg(systemOrgContext(orgId), async (tx) => {
    const found = await occurrenceOf(tx, orgId, module, record.id);
    if (!found) {
      if (rule) await startSeries(tx, deps, orgId, module, record, rule);
      return;
    }
    if (found.series.rule === rule) return;
    await tx.execute(endOf(found.series, clock(deps)));
    await tx
      .delete(schema.activityOccurrences)
      .where(
        and(
          eq(schema.activityOccurrences.organizationId, orgId),
          eq(schema.activityOccurrences.id, found.occurrence.id),
        ),
      );
    if (rule) await startSeries(tx, deps, orgId, module, record, rule);
  });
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
  const record = await records.get(module, recordId);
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
      (name) => ["Start_DateTime", "End_DateTime", "All_day"].includes(name) && writable.has(name),
    );
  const timeZone = await getOrganizationTimeZone(orgId);
  const changes: Fields = Object.fromEntries(
    names.map((name) => [
      name,
      name === "Remind_At" && module === "Tasks"
        ? relativeReminder(record.fields, timeZone)
        : (record.fields[name] ?? null),
    ]),
  );
  const time = activityWallStart(module, record.fields, timeZone)?.slice(10) ?? "T00:00";
  const times: Fields = moved
    ? Object.fromEntries(
        ["Start_DateTime", "End_DateTime", "All_day"].map((name) => [
          name,
          record.fields[name] ?? null,
        ]),
      )
    : {};
  // Records and template are stored in one transaction. When somebody else changed one of them
  // meanwhile, all of it starts again from what is stored then.
  const work = async () => {
    const { series, later } = await withOrg(systemOrgContext(orgId), async (tx) => {
      const found = await occurrenceOf(tx, orgId, module, recordId);
      if (found?.series.status !== "active") throw new NotFoundError("Series not found");
      const { series, occurrence } = found;
      return {
        series,
        later: await openLater(deps, tx, orgId, series.id, occurrence.occursAtWall),
      };
    });
    const template: Fields = { ...(series.template as Fields), ...changes, ...times };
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
    await storeWithRecords(
      records,
      orgId,
      sql`UPDATE activity_series SET template = ${JSON.stringify(Object.fromEntries(kept))}::jsonb,
        starts_at_wall = ${start}, updated_at = ${clock(deps).toISOString()}::timestamptz
        WHERE ${sameSeries(series)}`,
    );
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
    await storeWithRecords(records, orgId, endOf(series, clock(deps)));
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
            ),
          ),
      );
    },
  };
}
