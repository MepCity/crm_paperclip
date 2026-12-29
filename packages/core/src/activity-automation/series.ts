import { schema } from "@crm/db";
import { and, eq, gt, inArray } from "drizzle-orm";
import { expandRecurrence, UnsupportedRecurrenceError } from "../calendar/recurrence";
import { NotFoundError } from "../errors";
import { type JobHandler, jobKey } from "../jobs";
import { isClosed } from "../masking/model";
import type { FieldValue, ModuleMetadata, RecordData, RecordService } from "../records";
import { activityState } from "../records/activities";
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
 * Makes the missing upcoming occurrences and queues itself for when the first of them passes.
 * Occurrences missed during downtime are not made afterwards.
 */
export async function topUpSeries(
  deps: ActivityAutomationDeps,
  orgId: string,
  seriesId: string,
): Promise<number> {
  const ctx = await organizationSystemContext(orgId);
  const timeZone = await getOrganizationTimeZone(orgId);
  return withOrg(ctx, async (tx) => {
    const own = and(
      eq(schema.activitySeries.organizationId, orgId),
      eq(schema.activitySeries.id, seriesId),
    );
    const [series] = await tx.select().from(schema.activitySeries).where(own).for("update");
    if (series?.status !== "active") return 0;
    const now = clock(deps);
    /** From where on dates are made at a moment: a task is due the whole day. */
    const fromAt = (moment: Date) => {
      const wall = wallTimeOf(moment, timeZone);
      return series.recordModule === "Tasks" ? `${wall.slice(0, 10)}T00:00` : wall;
    };
    const from = fromAt(now);
    const existing = await tx
      .select()
      .from(schema.activityOccurrences)
      .where(
        and(
          eq(schema.activityOccurrences.organizationId, orgId),
          eq(schema.activityOccurrences.seriesId, seriesId),
        ),
      );
    let upcoming: string[];
    try {
      upcoming = expandRecurrence({
        rrule: series.rule,
        start: series.startsAtWall,
        windowStart: from > series.startsAtWall ? from : series.startsAtWall,
        windowEnd: `${Number(from.slice(0, 4)) + 60}-01-01T00:00`,
        storedOccurrences: existing.map((row) => row.occursAtWall),
        missed: (wall) =>
          !existing.some((row) => row.occursAtWall > wall && fromAt(row.createdAt) <= wall),
        // The first occurrence is the user's own record; it does not count as a later one.
        maxOccurrences: UPCOMING_OCCURRENCES + 1,
      }).slice(0, from > series.startsAtWall ? UPCOMING_OCCURRENCES : UPCOMING_OCCURRENCES + 1);
    } catch (error) {
      if (!(error instanceof UnsupportedRecurrenceError)) throw error;
      await tx.update(schema.activitySeries).set({ status: "failed", updatedAt: now }).where(own);
      return 0;
    }
    const records = deps.recordServiceFor(ctx);
    // Someone who deleted every occurrence, one by one or from a list, wants no new ones.
    if (!(await anyExists(records, existing))) {
      await tx.update(schema.activitySeries).set({ status: "ended", updatedAt: now }).where(own);
      return 0;
    }
    const made = new Set(existing.map((row) => row.occursAtWall));
    let created = 0;
    for (const wall of upcoming) {
      if (made.has(wall)) continue;
      const record = await records.create(
        series.recordModule,
        occurrenceFields(series, wall, timeZone),
        // The record store commits on its own; the key makes a replay find the same record.
        { idempotencyKey: jobKey("series", seriesId, wall) },
      );
      await tx.insert(schema.activityOccurrences).values({
        organizationId: orgId,
        seriesId,
        recordModule: series.recordModule,
        occursAtWall: wall,
        recordId: record.id,
        createdAt: now,
      });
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
  });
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

/** Ends the series after one occurrence and removes the open later ones. */
async function endSeriesAfter(
  tx: Transaction,
  deps: ActivityAutomationDeps,
  orgId: string,
  found: NonNullable<Awaited<ReturnType<typeof occurrenceOf>>>,
  remove: (module: string, id: string) => Promise<void>,
): Promise<void> {
  const { series, occurrence } = found;
  await tx
    .update(schema.activitySeries)
    .set({ status: "ended", updatedAt: clock(deps) })
    .where(
      and(eq(schema.activitySeries.organizationId, orgId), eq(schema.activitySeries.id, series.id)),
    );
  for (const record of await openLater(deps, tx, orgId, series.id, occurrence.occursAtWall))
    await remove(series.recordModule, record.id);
}

/** Follows a saved activity: starts, changes or ends its series. */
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
    // Repeat was turned off or changed here: the later ones go, and a new rule starts from this one.
    if (found.series.status === "active") {
      const records = deps.recordServiceFor(await organizationSystemContext(orgId));
      await endSeriesAfter(tx, deps, orgId, found, (name, id) => records.delete(name, [id]));
    }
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
  const { series, later } = await withOrg(systemOrgContext(orgId), async (tx) => {
    const found = await occurrenceOf(tx, orgId, module, recordId);
    if (found?.series.status !== "active") throw new NotFoundError("Series not found");
    return {
      series: found.series,
      later: await openLater(deps, tx, orgId, found.series.id, found.occurrence.occursAtWall),
    };
  });
  const changes: Fields = Object.fromEntries(
    names.map((name) => [
      name,
      name === "Remind_At" && module === "Tasks"
        ? relativeReminder(record.fields, timeZone)
        : (record.fields[name] ?? null),
    ]),
  );
  const template: Fields = { ...(series.template as Fields), ...changes };
  const time = activityWallStart(module, record.fields, timeZone)?.slice(10) ?? "T00:00";
  if (moved) {
    for (const name of ["Start_DateTime", "End_DateTime", "All_day"])
      template[name] = record.fields[name] ?? null;
  }
  // First the source of the occurrences still to come, so that a failure below loses none of it.
  await withOrg(systemOrgContext(orgId), (tx) =>
    tx
      .update(schema.activitySeries)
      .set({
        template: Object.fromEntries(
          Object.entries(template).filter(([, value]) => value !== null),
        ),
        updatedAt: clock(deps),
      })
      .where(
        and(
          eq(schema.activitySeries.organizationId, orgId),
          eq(schema.activitySeries.id, series.id),
        ),
      ),
  );
  for (const item of later) {
    const wall = activityWallStart(module, item.fields, timeZone);
    const times =
      moved && wall
        ? occurrenceFields({ ...series, template }, `${wall.slice(0, 10)}${time}`, timeZone)
        : null;
    await records.update(module, item.id, {
      ...changes,
      ...(times
        ? {
            All_day: template.All_day ?? false,
            Start_DateTime: times.Start_DateTime as FieldValue,
            End_DateTime: times.End_DateTime as FieldValue,
          }
        : {}),
    });
  }
  return later.length;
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
  return withOrg(systemOrgContext(orgId), async (tx) => {
    const found = await occurrenceOf(tx, orgId, module, recordId);
    if (found?.series.status !== "active") throw new NotFoundError("Series not found");
    let deleted = 1;
    // One by one: the user removes a series here, which is not the mass-delete tool.
    await records.delete(module, [recordId]);
    await endSeriesAfter(tx, deps, orgId, found, async (name, id) => {
      await records.delete(name, [id]);
      deleted++;
    });
    return deleted;
  });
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
