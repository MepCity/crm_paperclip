import { createHmac } from "node:crypto";
import { schema } from "@crm/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { currentAccessSnapshot } from "../access";
import { readBookingCalendar } from "../calendar/booking-calendar";
import { getDb } from "../database";
import { NotFoundError } from "../errors";
import { addDays, startOfZonedDay, zonedDay } from "../format/zone";
import { memberIdsOf, SERVICES } from "../records/booking";
import type { Criteria, FieldDefinition, RecordData, RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import {
  isSandbox,
  memberContext,
  organizationSystemContext,
  storedNames,
  withOrg,
} from "../tenancy";
import { userNameFor } from "../tenancy/personal-settings";
import type { OrgContext } from "../tenancy/types";
import { shiftOf } from "../tenancy/work-calendar";
import { derivePurposeKey, hashPublicKey } from "../webforms";
import { bookingWeek, minute, type Occupied, publicBookingSlots } from "./availability";
import type { BookingPublicForm } from "./model";
import {
  BookingError,
  type BookingFormRow,
  readBookingForm,
  toFieldOption,
  writableBookingFields,
} from "./settings";

export const reservations = schema.calendarBookings;
export type Reservation = typeof reservations.$inferSelect;
type Records = ReturnType<typeof createFixtureRecordService>;

export async function findPublicBooking(key: string) {
  if (!/^[\w-]{22}$/.test(key)) throw new BookingError("unavailable");
  const endpoints = schema.publicEndpointKeys;
  const [endpoint] = await getDb()
    .select({ orgId: endpoints.organizationId, id: endpoints.targetId })
    .from(endpoints)
    .where(
      and(
        eq(endpoints.keyHash, hashPublicKey(key)),
        eq(endpoints.kind, "calendar_booking"),
        isNull(endpoints.revokedAt),
      ),
    );
  if (!endpoint || (await isSandbox(endpoint.orgId))) throw new BookingError("unavailable");
  const ctx = await organizationSystemContext(endpoint.orgId);
  const form = await withOrg(ctx, (tx) => readBookingForm(tx, ctx.orgId, endpoint.id));
  if (!form?.active) throw new BookingError("unavailable");
  return { ctx: { ...ctx, userId: form.createdBy }, form };
}

export async function bookingMemberIds(ctx: OrgContext) {
  const members = await withOrg(ctx, (tx) =>
    tx
      .select({ id: schema.memberships.userId })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, ctx.orgId)),
  );
  return members.map(({ id }) => id);
}

export async function bookingHosts(
  ctx: OrgContext,
  form: BookingFormRow,
  records: Records,
  key: string,
) {
  const { config } = form;
  const service =
    config.kind === "appointment" && config.serviceId
      ? await records
          .get(SERVICES, config.serviceId)
          .then((record) => record.fields)
          .catch((error: unknown) => {
            if (error instanceof NotFoundError) return undefined;
            throw error;
          })
      : undefined;
  const ids =
    config.kind === "appointment"
      ? memberIdsOf(service?.Members)
      : config.team
        ? config.hosts
        : [form.createdBy];
  const formatName = userNameFor(storedNames(ctx).format);
  const secret = derivePurposeKey("calendar-booking-host");
  const { users, memberships } = schema;
  const members = await withOrg(ctx, (tx) =>
    tx
      .select({
        id: users.id,
        name: users.name,
        profile: users.profile,
      })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(eq(memberships.organizationId, ctx.orgId)),
  );
  const byId = new Map(members.map((row) => [row.id, row]));
  const hosts = ids.flatMap((id) => {
    const member = byId.get(id);
    if (!member) return [];
    return [
      {
        id,
        name: formatName(member),
        key: createHmac("sha256", secret)
          .update(key + id)
          .digest("base64url"),
      },
    ];
  });
  return {
    hosts,
    service,
    duration: config.kind === "appointment" ? Number(service?.Duration ?? 0) : config.duration,
  };
}

export async function creatorFields(form: BookingFormRow): Promise<FieldDefinition[]> {
  if (!form.config.fields.length) return [];
  const creator = await memberContext(form.organizationId, form.createdBy);
  if (!creator) return [];
  return writableBookingFields(creator, form.config.kind, await currentAccessSnapshot(creator));
}

export async function publicBookingForm(
  ctx: OrgContext,
  form: BookingFormRow,
  key: string,
): Promise<BookingPublicForm> {
  const { hosts, duration } = await bookingHosts(
    ctx,
    form,
    createFixtureRecordService(ctx, { system: true }),
    key,
  );
  const { config } = form;
  const definitions = await creatorFields(form);
  return {
    name: config.name,
    description: config.description,
    kind: config.kind,
    team: config.team,
    duration,
    location: config.kind === "meeting" && config.place === "Client location",
    labels: config.labels,
    hosts: hosts.map(({ key, name }) => ({ key, name })),
    fields: config.fields.flatMap((field) => {
      const definition = definitions.find(({ apiName }) => apiName === field.apiName);
      return definition && field.collect
        ? [
            {
              ...toFieldOption(definition),
              label: field.label || definition.label,
              required: Boolean(definition.required) && !field.value,
            },
          ]
        : [];
    }),
  };
}

const activityTimes = [
  {
    module: "Events",
    start: "Start_DateTime",
    end: "End_DateTime",
    viewId: "all-meetings",
    state: null,
  },
  {
    module: "Calls",
    start: "Call_Start_Time",
    end: null,
    viewId: "all-calls",
    state: "Outgoing_Call_Status",
  },
  {
    module: "Appointments__s",
    start: "Appointment_Start_Time",
    end: "Appointment_End_Time",
    viewId: "all-appointments",
    state: "Status",
  },
] as const;

function callMinutes(record: RecordData) {
  const duration = /^(\d+):([0-5]\d)$/.exec(String(record.fields.Call_Duration));
  return duration ? Number(duration[1]) + Number(duration[2]) / 60 : 0;
}

function ownsTime(record: RecordData, hostId: string, module: string) {
  const owner = record.fields.Owner;
  if (
    owner === hostId ||
    (owner && typeof owner === "object" && "id" in owner && owner.id === hostId)
  )
    return true;
  const people = record.fields.Participants;
  return (
    module === "Events" &&
    Array.isArray(people) &&
    people.some(
      (person) =>
        person &&
        typeof person === "object" &&
        "type" in person &&
        person.type === "user" &&
        "id" in person &&
        person.id === hostId,
    )
  );
}

export async function busyActivities(
  records: Records,
  hostId: string,
  from: string,
  to: string,
  held: Reservation[],
  except?: Reservation,
) {
  const byRecord = new Map(held.map((entry) => [`${entry.recordModule}:${entry.recordId}`, entry]));
  const occupied: Occupied[] = [];
  const live = new Set<string>();
  // The record list compares whole days. Keep both boundary dates in the scan.
  const dayBefore = addDays(from, -1);
  const dayAfter = addDays(to, 1);
  for (const { module, start, end, viewId, state } of activityTimes) {
    const filters: Criteria = end
      ? {
          groupOperator: "and",
          group: [
            { field: start, comparator: "less_than", value: dayAfter },
            { field: end, comparator: "greater_than", value: dayBefore },
          ],
        }
      : { field: start, comparator: "between", value: [from, to] };
    for (let page = 1; ; page++) {
      const result = await records.list(module, {
        fields: [
          "Owner",
          start,
          ...(end ? [end] : ["Call_Duration"]),
          ...(state ? [state] : ["Participants"]),
        ],
        viewId,
        filters,
        page,
        perPage: 100,
      });
      for (const record of result.records) {
        if (except?.recordId === record.id && except.recordModule === module) continue;
        if (!ownsTime(record, hostId, module) || (state && record.fields[state] === "Cancelled"))
          continue;
        const starts = Date.parse(String(record.fields[start]));
        const ends = end
          ? Date.parse(String(record.fields[end]))
          : starts + callMinutes(record) * minute;
        if (!(ends > starts)) continue;
        const booking = byRecord.get(`${module}:${record.id}`);
        if (booking) live.add(booking.id);
        occupied.push({
          start: starts,
          end: ends,
          ...(booking
            ? {
                formId: booking.formId,
                before: booking.bufferBefore,
                after: booking.bufferAfter,
              }
            : {}),
        });
      }
      if (!result.moreRecords) break;
    }
  }
  return { live, occupied };
}

export async function slotsForHost({
  ctx,
  form,
  records,
  hostId,
  range,
  service,
  duration,
  now,
  except,
}: {
  ctx: OrgContext;
  form: BookingFormRow;
  records: Records;
  hostId: string;
  range: { start: number; end: number };
  service?: RecordInput;
  duration: number;
  now: Date;
  except?: Reservation;
}): Promise<number[]> {
  const calendar = await readBookingCalendar(ctx, new Date(range.start - 2 * 1440 * minute));
  const [work] = await withOrg(ctx, (tx) =>
    tx
      .select({
        shifts: schema.organizations.shifts,
        hours: schema.organizations.businessHours,
      })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.orgId)),
  );
  if (!work?.hours) return [];
  const shift = shiftOf(work.shifts, hostId);
  const hours = shift
    ? {
        ...calendar.hours,
        workDays: shift.workDays,
        workStart: shift.workStart,
        workEnd: shift.workEnd,
      }
    : calendar.hours;
  const zone = calendar.timeZone;
  const horizon = addDays(zonedDay(now, zone), form.config.horizon + 1);
  const cutoff = startOfZonedDay(horizon, zone) ?? now.getTime();
  const end = Math.min(range.end, cutoff);
  const start = Math.max(range.start, now.getTime());
  if (end <= start) return [];
  const week = (at: number) => bookingWeek(zonedDay(at, zone), hours.weekStartsOn);
  const from = addDays(week(start), -3);
  const to = addDays(week(end), 10);
  const held = await withOrg(ctx, (tx) =>
    tx
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.organizationId, ctx.orgId),
          eq(reservations.hostId, hostId),
          isNull(reservations.cancelledAt),
          sql`${reservations.startsAt} >= ${from}::date - interval '2 days' and ${reservations.startsAt} < ${to}::date + interval '2 days'`,
        ),
      ),
  );
  const { live, occupied } = await busyActivities(records, hostId, from, to, held, except);
  const busy = occupied.concat(
    calendar.unavailable
      .filter(({ userId }) => userId === hostId)
      .map(({ startsAt, endsAt }) => ({ start: Date.parse(startsAt), end: Date.parse(endsAt) })),
  );
  const appointmentStarts =
    service && form.config.perSlot
      ? await withOrg(ctx, async (tx) => {
          const { rows } = await tx.execute<{ start: string }>(sql`
          select r.data->'fields'->>'Appointment_Start_Time' as start
          from calendar_bookings b join record_store_entries r
            on r.organization_id = b.organization_id and r.kind = 'record'
            and r.module = b.record_module and r.entry_key = b.record_id
          where b.organization_id = ${ctx.orgId} and b.form_id = ${form.id} and b.cancelled_at is null
            and b.id is distinct from ${except?.id ?? null}::uuid
            and coalesce(r.data->'fields'->>'Status', '') <> 'Cancelled'
            and b.starts_at >= ${from}::date and b.starts_at < ${to}::date`);
          return rows.map(({ start }) => Date.parse(start));
        })
      : [];
  return publicBookingSlots({
    config: form.config,
    calendar: { ...calendar, hours },
    service,
    duration,
    range,
    now: now.getTime(),
    busy,
    existing: held
      .filter((booking) => booking.formId === form.id && live.has(booking.id))
      .map(({ startsAt, endsAt }) => ({ start: startsAt.getTime(), end: endsAt.getTime() })),
    formId: form.id,
    appointmentStarts,
  });
}
