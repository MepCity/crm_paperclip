import { randomBytes } from "node:crypto";
import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { bookingCalendarLockKey } from "../calendar/booking-lock";
import { addressSubject } from "../compliance/subject";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { addDays, startOfZonedDay, zonedDay } from "../format/zone";
import { APPOINTMENTS, SERVICES } from "../records/booking";
import type { FieldValue, RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { withOrg, withReservedOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { shiftOf } from "../tenancy/work-calendar";
import {
  checkRateLimit,
  computeClientHash,
  createRenderToken,
  derivePurposeKey,
  hashPublicKey,
  submittedValue,
  verifyRenderToken,
  type WebformAutomation,
  withDeferredAutomation,
} from "../webforms";
import { defaultModuleView } from "../webforms/duplicate-match";
import { minute, publicBookingSlots } from "./availability";
import { type BookingConfirmation, type BookingRequest, bookingModules } from "./model";
import {
  bookingHosts,
  bookingMemberIds,
  creatorFields,
  findPublicBooking,
  publicBookingForm,
  type Reservation,
  reservations,
  slotsForHost,
} from "./public-data";
import { BookingError, type BookingFormRow } from "./settings";

type Records = ReturnType<typeof createFixtureRecordService>;
type OrgTransaction = Parameters<Parameters<Records["storeWithUnit"]>[0]>[0];
type Write = Extract<BookingRequest, { action: "book" | "move" | "cancel" }>;
type Book = Extract<Write, { action: "book" }>;
const iso = (instant: number) => new Date(instant).toISOString();

function summary(
  form: BookingFormRow,
  start: number,
  end: number,
  host: string,
  now: number,
): BookingConfirmation {
  return {
    start: iso(start),
    end: iso(end),
    host,
    canMove: canChange(start, form.config.reschedule, now),
    canCancel: canChange(start, form.config.cancel, now),
  };
}

function canChange(start: number, cutoff: number | null, now: number) {
  return cutoff !== null && start > now && start - now >= cutoff * minute;
}

async function managementBooking(ctx: OrgContext, form: BookingFormRow, token: string) {
  const [held] = await withOrg(ctx, (tx) =>
    tx
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.organizationId, ctx.orgId),
          eq(reservations.formId, form.id),
          eq(reservations.tokenHash, hashPublicKey(token)),
        ),
      ),
  );
  if (!held || held.cancelledAt) throw new BookingError("expired");
  return held;
}

async function extraFields(form: BookingFormRow, input: Book, zone: string): Promise<RecordInput> {
  const definitions = await creatorFields(form);
  const fields: Record<string, FieldValue> = {};
  for (const name of Object.keys(input.fields)) {
    if (!form.config.fields.some(({ collect, apiName }) => collect && apiName === name))
      throw new BookingError("invalid");
  }
  for (const field of form.config.fields) {
    const definition = definitions.find(({ apiName }) => apiName === field.apiName);
    if (!definition) continue;
    const value = (field.collect ? input.fields[field.apiName]?.trim() : null) || field.value;
    if (!value) continue;
    const read = submittedValue(
      definition,
      definition.dataType === "multiselectpicklist" ? value.split("\n") : value,
      zone,
    );
    if ("problem" in read) throw new BookingError("invalid", field.apiName);
    fields[field.apiName] = read.value;
  }
  return fields;
}

const normalizedPhone = (phone: string) => phone.replace(/[^0-9]/g, "");

async function findParent(
  ctx: OrgContext,
  records: Records,
  modules: readonly string[],
  input: Book,
) {
  for (const module of modules) {
    const { fields } = await records.getModule(module);
    if (!fields.some(({ apiName }) => apiName === "Email")) continue;
    const result = await records.list(module, {
      viewId: defaultModuleView(module),
      page: 1,
      perPage: 1,
      fields: ["Email"],
      filters: { field: "Email", comparator: "equal", value: input.email.toLowerCase() },
    });
    const record = result.records[0];
    if (record) return { module, id: record.id };
  }
  const phone = normalizedPhone(input.phone);
  if (!phone) return null;
  const sources = sql.join(
    modules.map((module) => sql`${module}`),
    sql`,`,
  );
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute<{ module: string; id: string }>(sql`
    select module, entry_key as id from record_store_entries
    where organization_id = ${ctx.orgId} and kind = 'record' and module in (${sources})
      and (regexp_replace(data->'fields'->>'Phone', '[^0-9]', '', 'g') = ${phone}
        or regexp_replace(data->'fields'->>'Mobile', '[^0-9]', '', 'g') = ${phone})
      and coalesce(data->'fields'->>'Converted__s', 'false') <> 'true'
    order by array_position(array[${sources}]::text[], module), created_revision, created_ordinal limit 1`),
  );
  return rows[0] ?? null;
}

async function createActivity(
  ctx: OrgContext,
  records: Records,
  form: BookingFormRow,
  input: Book,
  hostId: string,
  start: number,
  end: number,
  zone: string,
) {
  const { config } = form;
  const extra = await extraFields(form, input, zone);
  const base = { ...extra, Owner: hostId };
  let parent = null;
  switch (config.kind) {
    case "meeting": {
      if (config.place === "Client location" && !input.location)
        throw new BookingError("invalid", "location");
      const record = await records.create("Events", {
        ...base,
        Event_Title: input.name,
        Meeting_Venue__s: config.place,
        All_day: false,
        ...(config.place === "Client location" ? { Venue: input.location } : {}),
        Start_DateTime: iso(start),
        End_DateTime: iso(end),
        Participants: [{ type: "email", id: null, name: input.name, email: input.email }],
      });
      return { record, parent };
    }
    case "call": {
      parent = await findParent(ctx, records, ["Contacts", "Leads"], input);
      const record = await records.create("Calls", {
        ...base,
        Subject: input.name,
        Call_Type: "Outbound",
        Outgoing_Call_Status: "Scheduled",
        Call_Start_Time: iso(start),
        Call_Duration: `${String((end - start) / minute).padStart(2, "0")}:00`,
        ...(parent ? { Who_Id: parent } : {}),
      });
      return { record, parent };
    }
    case "appointment": {
      parent = await findParent(ctx, records, [config.parentModule], input);
      if (!parent && config.createContact) {
        parent = await findParent(ctx, records, ["Contacts"], input);
        if (!parent) {
          const contact = await records.create("Contacts", {
            Last_Name: input.name,
            Email: input.email,
            Phone: input.phone || null,
            Owner: hostId,
          });
          parent = { module: "Contacts", id: contact.id };
        }
      }
      if (!parent || !config.serviceId) throw new BookingError("invalid");
      const record = await records.create(APPOINTMENTS, {
        ...base,
        Appointment_Name: input.name,
        Appointment_For: parent,
        Service_Name: { module: SERVICES, id: config.serviceId },
        Appointment_Start_Time: iso(start),
      });
      return { record, parent };
    }
  }
}

async function stat(
  tx: OrgTransaction,
  form: BookingFormRow,
  day: string,
  metric: "booked" | "rescheduled" | "cancelled",
) {
  await tx.query(
    `insert into calendar_booking_daily (organization_id, form_id, day, ${metric})
    values ($1, $2, $3, 1) on conflict (organization_id, form_id, day)
    do update set ${metric} = calendar_booking_daily.${metric} + 1`,
    [form.organizationId, form.id, day],
  );
}

async function guardForm(tx: OrgTransaction, form: BookingFormRow) {
  const formStillActive = await tx.query(
    `select 1 from calendar_booking_forms
    where organization_id = $1 and id = $2 and active and deleted_at is null and updated_at = $3 for share`,
    [form.organizationId, form.id, form.updatedAt],
  );
  if (!formStillActive.rowCount) throw new BookingError("unavailable");
}

async function guardCommit(
  tx: OrgTransaction,
  ctx: OrgContext,
  form: BookingFormRow,
  hostId: string,
  start: number,
  end: number,
  service: RecordInput | undefined,
  now: Date,
) {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
    bookingCalendarLockKey(ctx.orgId),
  ]);
  await guardForm(tx, form);
  const [working] = await withReservedOrg(ctx, (identity) =>
    identity
      .select({
        timeZone: schema.organizations.timeZone,
        hours: schema.organizations.businessHours,
        holidays: schema.organizations.holidays,
        shifts: schema.organizations.shifts,
      })
      .from(schema.organizations)
      .innerJoin(
        schema.memberships,
        and(
          eq(schema.memberships.organizationId, schema.organizations.id),
          eq(schema.memberships.userId, hostId),
        ),
      )
      .where(eq(schema.organizations.id, ctx.orgId)),
  );
  if (!working?.hours) throw new BookingError("slot");
  const shift = shiftOf(working.shifts, hostId);
  const hours = shift ? { ...working.hours, ...shift } : working.hours;
  const absence = await tx.query(
    `select 1 from calendar_unavailability
    where organization_id = $1 and user_id = $2 and starts_at < $3 and ends_at > $4 limit 1`,
    [
      form.organizationId,
      hostId,
      iso(end + form.config.after * minute),
      iso(start - form.config.before * minute),
    ],
  );
  if (
    absence.rowCount ||
    !publicBookingSlots({
      config: form.config,
      formId: form.id,
      service,
      duration: (end - start) / minute,
      now: now.getTime(),
      range: { start, end: start + 1 },
      busy: [],
      existing: [],
      calendar: {
        timeZone: working.timeZone,
        hours,
        holidays: working.holidays.map(({ date }) => date),
        businessAddress: "",
        unavailable: [],
      },
    }).includes(start)
  )
    throw new BookingError("slot");
}

async function updateActivity(
  records: Records,
  held: Reservation,
  cancel: boolean,
  start: number,
  end: number,
) {
  if (held.recordModule === "Events") {
    if (cancel) await records.delete("Events", [held.recordId]);
    else
      await records.update("Events", held.recordId, {
        Start_DateTime: iso(start),
        End_DateTime: iso(end),
      });
  } else if (held.recordModule === "Calls") {
    await records.update(
      "Calls",
      held.recordId,
      cancel
        ? { Outgoing_Call_Status: "Cancelled" }
        : { Call_Start_Time: iso(start), Outgoing_Call_Status: "Scheduled" },
    );
  } else {
    const note = "Calendar booking";
    await records.update(
      APPOINTMENTS,
      held.recordId,
      cancel
        ? { Status: "Cancelled", Cancellation_Reason: "By Customer", Cancellation_Note: note }
        : {
            Appointment_Start_Time: iso(start),
            Reschedule_Reason: "By Customer",
            Reschedule_Note: note,
          },
    );
  }
}

async function writeBooking(
  ctx: OrgContext,
  form: BookingFormRow,
  key: string,
  request: Write,
  clock: () => Date,
  automation?: WebformAutomation,
) {
  return withDeferredAutomation(async (defer) => {
    const records = createFixtureRecordService(ctx, {
      system: true,
      source: "calendar_booking",
      actorName: form.config.name,
      now: clock,
      listMemberIds: () => bookingMemberIds(ctx),
      ...(automation ? { writeObserver: automation.observer(ctx, form.createdBy, defer) } : {}),
    });
    return records.atomically(async () => {
      const now = clock();
      const zone = ctx.orgTimeZone ?? "Europe/Istanbul";
      const day = zonedDay(now, zone);
      const held =
        request.action === "book" ? undefined : await managementBooking(ctx, form, request.token);
      if (held) {
        const cutoff = request.action === "cancel" ? form.config.cancel : form.config.reschedule;
        if (!canChange(held.startsAt.getTime(), cutoff, now.getTime()))
          throw new BookingError("expired");
        const current = await records.get(held.recordModule, held.recordId);
        if (
          current.fields.Status === "Cancelled" ||
          current.fields.Outgoing_Call_Status === "Cancelled"
        )
          throw new BookingError("expired");
      }
      if (request.action === "cancel" && held) {
        await updateActivity(records, held, true, 0, 0);
        if (
          !records.storeWithUnit(async (tx) => {
            await guardForm(tx, form);
            if (!canChange(held.startsAt.getTime(), form.config.cancel, clock().getTime()))
              throw new BookingError("expired");
            const changed = await tx.query(
              `update calendar_bookings set cancelled_at = $3
            where organization_id = $1 and id = $2 and cancelled_at is null`,
              [ctx.orgId, held.id, now],
            );
            if (!changed.rowCount) throw new BookingError("expired");
            await stat(tx, form, day, "cancelled");
          })
        )
          throw new Error("A booking needs durable storage.");
        return { cancelled: true as const };
      }
      if (request.action === "cancel") throw new BookingError("expired");
      const { hosts, service, duration } = await bookingHosts(ctx, form, records, key);
      const host = hosts.find(
        (candidate) => candidate.key === request.host && (!held || candidate.id === held.hostId),
      );
      if (!host) throw new BookingError("slot");
      const start = Date.parse(request.start);
      if (held?.startsAt.getTime() === start) throw new BookingError("slot");
      const length = held ? (held.endsAt.getTime() - held.startsAt.getTime()) / minute : duration;
      const end = start + length * minute;
      const slots = await slotsForHost({
        ctx,
        form,
        records,
        hostId: host.id,
        range: { start, end: start + 1 },
        service,
        duration: length,
        now,
        except: held,
      });
      if (!slots.includes(start)) throw new BookingError("slot");
      const confirmation = summary(form, start, end, host.name, now.getTime());
      if (request.action === "move" && held) {
        await updateActivity(records, held, false, start, end);
        if (
          !records.storeWithUnit(async (tx) => {
            await guardCommit(tx, ctx, form, host.id, start, end, service, clock());
            if (!canChange(held.startsAt.getTime(), form.config.reschedule, clock().getTime()))
              throw new BookingError("expired");
            const changed = await tx.query(
              `update calendar_bookings set starts_at = $3, ends_at = $4
            where organization_id = $1 and id = $2 and cancelled_at is null`,
              [ctx.orgId, held.id, iso(start), iso(end)],
            );
            if (!changed.rowCount) throw new BookingError("expired");
            await stat(tx, form, day, "rescheduled");
          })
        )
          throw new Error("A booking needs durable storage.");
        return { confirmation, moved: true as const };
      }
      if (request.action !== "book" || request.trap) throw new BookingError("invalid");
      const phone = form.config.kind === "meeting" ? "" : normalizedPhone(request.phone);
      if (
        (form.config.kind !== "meeting" && request.phone && !/^[+\d ().-]+$/.test(request.phone)) ||
        ((phone || form.config.kind === "call") && !/^\d{6,20}$/.test(phone)) ||
        (form.config.kind === "appointment" && request.phone && !phone)
      )
        throw new BookingError("invalid", "phone");
      const email = request.email.toLowerCase();
      const token = randomBytes(32).toString("base64url");
      const { record, parent } = await createActivity(
        ctx,
        records,
        form,
        request,
        host.id,
        start,
        end,
        zone,
      );
      if (
        !records.storeWithUnit(async (tx) => {
          await guardCommit(tx, ctx, form, host.id, start, end, service, clock());
          const erased = await tx.query(
            `select 1 from compliance_erasures
          where organization_id = $1 and subject = $2 limit 1`,
            [ctx.orgId, addressSubject(ctx.orgId, email)],
          );
          if (erased.rowCount) throw new BookingError("invalid");
          const prior = await tx.query(
            `select 1 from calendar_bookings b
          join record_store_entries r on r.organization_id = b.organization_id and r.module = b.record_module
            and r.entry_key = b.record_id and r.kind = 'record'
          where b.organization_id = $1 and b.form_id = $2 and b.email = $3 and b.phone = $4
            and b.cancelled_at is null and b.ends_at > $5
            and coalesce(r.data->'fields'->>'Status', r.data->'fields'->>'Outgoing_Call_Status', '') not in ('Cancelled', 'Completed')
          limit 1`,
            [ctx.orgId, form.id, email, phone, now],
          );
          if (prior.rowCount) throw new BookingError("duplicate");
          await tx.query(
            `insert into calendar_bookings
          (organization_id, form_id, host_id, starts_at, ends_at, record_module, record_id,
            parent_module, parent_id, email, phone, token_hash, buffer_before, buffer_after)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            [
              ctx.orgId,
              form.id,
              host.id,
              iso(start),
              iso(end),
              bookingModules[form.config.kind],
              record.id,
              parent?.module,
              parent?.id,
              email,
              phone,
              hashPublicKey(token),
              form.config.before,
              form.config.after,
            ],
          );
          await stat(tx, form, day, "booked");
        })
      )
        throw new Error("A booking needs durable storage.");
      return { confirmation, token, redirect: form.config.successUrl };
    });
  });
}

export async function handlePublicBooking(
  key: string,
  request: BookingRequest,
  ip: string,
  automation?: WebformAutomation,
  clock = () => new Date(),
) {
  const { ctx, form } = await findPublicBooking(key);
  const now = clock();
  const rate = await withOrg(ctx, (tx) =>
    checkRateLimit(tx, {
      orgId: ctx.orgId,
      formId: form.id,
      clientHash: computeClientHash(ip),
      now,
      isRender:
        request.action === "view" || request.action === "manage" || request.action === "slots",
    }),
  );
  if (!rate.allowed) throw new BookingError("rate");
  const secret = derivePurposeKey("calendar-booking-render");
  if (request.action === "view") {
    const publicForm = await publicBookingForm(ctx, form, key);
    await withOrg(ctx, (tx) =>
      tx.execute(sql`insert into calendar_booking_daily (organization_id, form_id, day, visits)
      values (${ctx.orgId}, ${form.id}, ${zonedDay(now, ctx.orgTimeZone ?? "Europe/Istanbul")}, 1)
      on conflict (organization_id, form_id, day) do update set visits = calendar_booking_daily.visits + 1`),
    );
    return {
      form: publicForm,
      renderToken: createRenderToken(
        {
          orgId: "calendar-booking",
          formId: key,
          versionId: form.updatedAt.toISOString(),
          issuedAt: now.getTime(),
        },
        secret,
      ),
    };
  }
  const token = verifyRenderToken(request.renderToken, secret);
  if (
    !token.ok ||
    token.payload.formId !== key ||
    token.payload.versionId !== form.updatedAt.toISOString() ||
    now.getTime() - token.payload.issuedAt > 2 * 60 * minute ||
    token.payload.issuedAt > now.getTime()
  )
    throw new BookingError("expired");
  const records = createFixtureRecordService(ctx, { system: true });
  if (request.action === "manage") {
    const held = await managementBooking(ctx, form, request.token);
    const { hosts } = await bookingHosts(ctx, form, records, key);
    const host = hosts.find(({ id }) => id === held.hostId);
    const confirmation = summary(
      form,
      held.startsAt.getTime(),
      held.endsAt.getTime(),
      host?.name ?? "",
      now.getTime(),
    );
    return {
      confirmation: { ...confirmation, canMove: confirmation.canMove && Boolean(host) },
      host: host?.key,
    };
  }
  if (request.action === "slots") {
    const held = request.token ? await managementBooking(ctx, form, request.token) : undefined;
    if (held && !canChange(held.startsAt.getTime(), form.config.reschedule, now.getTime()))
      throw new BookingError("expired");
    const { hosts, service, duration } = await bookingHosts(ctx, form, records, key);
    const host = hosts.find(({ key, id }) => key === request.host && (!held || id === held.hostId));
    if (!host || !duration) return [];
    const first = `${request.month}-01`;
    const next = `${addDays(first, 32).slice(0, 7)}-01`;
    const start = startOfZonedDay(first, request.zone);
    const end = startOfZonedDay(next, request.zone);
    if (start === undefined || end === undefined) return [];
    const slots = await slotsForHost({
      ctx,
      form,
      records,
      hostId: host.id,
      range: { start, end },
      service,
      now,
      except: held,
      duration: held ? (held.endsAt.getTime() - held.startsAt.getTime()) / minute : duration,
    });
    return slots.map(iso);
  }
  try {
    return await writeBooking(ctx, form, key, request, clock, automation);
  } catch (error) {
    if (
      error instanceof ValidationError ||
      error instanceof NotFoundError ||
      error instanceof ConflictError
    )
      throw new BookingError(
        "invalid",
        undefined,
        request.action === "book" ? form.config.failureUrl : null,
      );
    if (
      request.action === "book" &&
      error instanceof BookingError &&
      error.code === "invalid" &&
      !error.field &&
      !request.trap
    )
      throw new BookingError("invalid", undefined, form.config.failureUrl);
    throw error;
  }
}
