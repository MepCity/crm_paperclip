import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type AccessSnapshot, can, fieldAccess, getAccessSnapshot } from "../access";
import { ForbiddenError, NotFoundError } from "../errors";
import { addDays, zonedDay } from "../format/zone";
import { memberIdsOf, SERVICES } from "../records/booking";
import { createFixtureRecordService } from "../records/fixture";
import { isSandbox, listMembers, memberContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { derivePublicKey, isFieldEligible, submittedValue } from "../webforms";
import {
  type BookingConfig,
  type BookingFieldOption,
  type BookingKind,
  type BookingStats,
  bookingConfig,
  bookingModules,
  emptyBookingStats,
} from "./model";

export const forms = schema.calendarBookingForms;
export type BookingFormRow = typeof forms.$inferSelect & { config: BookingConfig };
export type BookingSettingsForm = {
  id: string;
  active: boolean;
  key: string;
  config: BookingConfig;
  updatedBy: string;
  serviceName: string;
  missingHost: boolean;
};

export class BookingError extends Error {
  constructor(
    readonly code: "invalid" | "unavailable" | "limit" | "slot" | "duplicate" | "expired" | "rate",
    readonly field?: string,
    readonly redirect?: string | null,
  ) {
    super(code);
  }
}

const accessModule = (kind: BookingKind) =>
  kind === "meeting" ? "Meetings" : bookingModules[kind];
export const managesBookings = (access: AccessSnapshot): boolean =>
  access.profileKind === "administrator" || access.permissions.admin.manageCalendarBooking;

export const bookingRights = (access: AccessSnapshot) => ({
  team: managesBookings(access),
  meeting: can(access, "Meetings", "create"),
  call: can(access, "Calls", "create"),
});

function mayEdit(ctx: OrgContext, access: AccessSnapshot, config: BookingConfig, creator: string) {
  return config.team || config.kind === "appointment"
    ? managesBookings(access)
    : ctx.userId === creator && can(access, accessModule(config.kind), "create");
}

const serverFields = new Set([
  "Event_Title",
  "Participants",
  "Venue",
  "Meeting_Venue__s",
  "Start_DateTime",
  "End_DateTime",
  "All_day",
  "Recurring_Activity",
  "Recurring_Activity__s",
  "Subject",
  "Call_Type",
  "Outgoing_Call_Status",
  "Call_Start_Time",
  "Call_Duration",
  "Call_Duration_in_seconds",
  "Appointment_Name",
  "Appointment_Start_Time",
  "Appointment_End_Time",
  "Duration",
  "Status",
  "Reschedule_Reason",
  "Reschedule_Note",
  "Cancellation_Reason",
  "Cancellation_Note",
]);

export async function writableBookingFields(
  ctx: OrgContext,
  kind: BookingKind,
  access: AccessSnapshot,
) {
  const { fields } = await createFixtureRecordService(ctx, { system: true }).getModule(
    bookingModules[kind],
  );
  return fields.filter(
    (field) =>
      isFieldEligible(field) &&
      !serverFields.has(field.apiName) &&
      fieldAccess(access, accessModule(kind), field.apiName) === "read_write",
  );
}

export async function bookingEditorOptions(ctx: OrgContext, kind: BookingKind, team: boolean) {
  const access = await getAccessSnapshot(ctx);
  const config = { kind, team } as BookingConfig;
  if (!mayEdit(ctx, access, config, ctx.userId)) throw new ForbiddenError();
  const people = await listMembers(ctx);
  const records = createFixtureRecordService(ctx, { access: async () => access });
  const services = [];
  if (kind === "appointment" && can(access, SERVICES, "view")) {
    for (let page = 1; ; page++) {
      const result = await records.list(SERVICES, {
        viewId: "all-services",
        page,
        perPage: 100,
        fields: ["Service_Name", "Members"],
      });
      for (const { id, fields } of result.records) {
        services.push({
          id,
          name: String(fields.Service_Name ?? ""),
          hosts: memberIdsOf(fields.Members),
        });
      }
      if (!result.moreRecords) break;
    }
  }
  const fields = (await writableBookingFields(ctx, kind, access)).map(toFieldOption);
  return { people: people.map(({ userId, name }) => ({ id: userId, name })), services, fields };
}

export function toFieldOption(
  field: Awaited<ReturnType<typeof writableBookingFields>>[number],
): BookingFieldOption {
  return {
    apiName: field.apiName,
    label: field.label,
    dataType: field.dataType,
    required: Boolean(field.required),
    choices:
      field.picklist?.map(({ storedValue, displayValue }) => ({ storedValue, displayValue })) ?? [],
  };
}

function formKey(row: BookingFormRow) {
  return derivePublicKey(row.organizationId, row.id, row.createdAt);
}

export async function readBookingForm(tx: Transaction, orgId: string, id: string, lock = false) {
  const query = tx
    .select()
    .from(forms)
    .where(
      and(eq(forms.organizationId, orgId), sql`${forms.id}::text = ${id}`, isNull(forms.deletedAt)),
    );
  const [row] = await (lock ? query.for("update") : query);
  return row as BookingFormRow | undefined;
}

export async function listBookingSettings(ctx: OrgContext) {
  const access = await getAccessSnapshot(ctx);
  const rights = bookingRights(access);
  if (!rights.team && !rights.meeting && !rights.call) throw new ForbiddenError();
  const rows = await withOrg(ctx, (tx) =>
    tx
      .select()
      .from(forms)
      .where(and(eq(forms.organizationId, ctx.orgId), isNull(forms.deletedAt)))
      .orderBy(forms.createdAt),
  );
  const people = await listMembers(ctx);
  const names = new Map(people.map(({ userId, name }) => [userId, name]));
  const records = createFixtureRecordService(ctx, { access: async () => access });
  const visible: BookingSettingsForm[] = [];
  for (const row of rows as BookingFormRow[]) {
    if (!mayEdit(ctx, access, row.config, row.createdBy)) continue;
    const service = row.config.serviceId
      ? await records.get(SERVICES, row.config.serviceId).catch((error: unknown) => {
          if (error instanceof NotFoundError || error instanceof ForbiddenError) return null;
          throw error;
        })
      : null;
    const hostIds =
      row.config.kind === "appointment"
        ? memberIdsOf(service?.fields.Members)
        : row.config.team
          ? row.config.hosts
          : [row.createdBy];
    visible.push({
      id: row.id,
      config: row.config,
      active: row.active,
      key: formKey(row).publicKey,
      updatedBy: names.get(row.updatedBy) ?? "",
      serviceName: String(service?.fields.Service_Name ?? ""),
      missingHost: hostIds.length === 0 || hostIds.some((id) => !names.has(id)),
    });
  }
  return { forms: visible, rights, userName: names.get(ctx.userId) ?? "" };
}

type Command =
  | { action: "save"; id?: string; config: unknown }
  | { action: "activate" | "deactivate" | "delete" | "duplicate"; id: string };

export async function changeBookingForm(ctx: OrgContext, command: Command): Promise<void> {
  const sandbox = await isSandbox(ctx.orgId);
  if (sandbox && command.action === "activate") throw new BookingError("unavailable");
  const access = await getAccessSnapshot(ctx);
  const existing = command.id
    ? await withOrg(ctx, (tx) => readBookingForm(tx, ctx.orgId, command.id ?? ""))
    : undefined;
  if (command.id && !existing) throw new NotFoundError();
  const parsed = command.action === "save" ? bookingConfig.safeParse(command.config) : undefined;
  if (parsed && !parsed.success)
    throw new BookingError("invalid", String(parsed.error.issues[0]?.path[0]));
  const candidate = parsed?.data ?? existing?.config;
  if (!candidate) throw new BookingError("invalid");
  const creator = existing?.createdBy ?? ctx.userId;
  const config = { ...candidate, team: candidate.kind === "appointment" || candidate.team };
  if (
    !mayEdit(ctx, access, config, creator) ||
    (existing && !mayEdit(ctx, access, existing.config, creator))
  )
    throw new ForbiddenError();
  if (existing && (config.kind !== existing.config.kind || config.team !== existing.config.team))
    throw new BookingError("invalid");
  if (command.action === "save" || command.action === "activate") {
    const allowed = await writableBookingFields(ctx, config.kind, access);
    const original =
      creator === ctx.userId || !config.fields.length
        ? null
        : await memberContext(ctx.orgId, creator);
    const originalAllowed = original
      ? await writableBookingFields(original, config.kind, await getAccessSnapshot(original))
      : creator === ctx.userId
        ? allowed
        : [];
    for (const field of config.fields) {
      const definition = allowed.find(({ apiName }) => apiName === field.apiName);
      if (!definition || !originalAllowed.some(({ apiName }) => apiName === field.apiName))
        throw new BookingError("invalid", "fields");
      if (
        field.value &&
        "problem" in
          submittedValue(
            definition,
            definition.dataType === "multiselectpicklist" ? field.value.split("\n") : field.value,
            ctx.orgTimeZone ?? "Europe/Istanbul",
          )
      )
        throw new BookingError("invalid", "fields");
    }
    if (config.kind === "appointment") {
      const service = await createFixtureRecordService(ctx, { access: async () => access }).get(
        SERVICES,
        config.serviceId ?? "",
      );
      const members = memberIdsOf(service.fields.Members);
      if (!members.length) throw new BookingError("invalid", "hosts");
      config.hosts = members;
    } else if (config.team) {
      const members = new Set((await listMembers(ctx)).map(({ userId }) => userId));
      if (config.hosts.some((id) => !members.has(id))) throw new BookingError("invalid", "hosts");
      config.hosts = [...new Set(config.hosts)];
    } else {
      config.hosts = [creator];
    }
  }
  await withOrg(ctx, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('calendar_booking:' || ${ctx.orgId}, 0))`,
    );
    if (existing) {
      const current = await readBookingForm(tx, ctx.orgId, existing.id, true);
      if (!current || current.updatedAt.getTime() !== existing.updatedAt.getTime())
        throw new BookingError("expired");
    }
    const active =
      !sandbox &&
      (command.action === "activate" || (command.action === "save" && (existing?.active ?? true)));
    if (active && !existing?.active) {
      const group = config.team
        ? sql`config->>'team' = 'true'`
        : sql`config->>'team' = 'false' and created_by = ${creator}`;
      const { rows } = await tx.execute<{ total: number }>(sql`
        select count(*)::int as total from calendar_booking_forms
        where organization_id = ${ctx.orgId} and active and deleted_at is null and ${group}`);
      if ((rows[0]?.total ?? 0) >= (config.team ? 25 : 3)) throw new BookingError("limit");
    }
    if (!existing || command.action === "duplicate") {
      const now = new Date();
      const row: BookingFormRow = {
        id: randomUUID(),
        organizationId: ctx.orgId,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
        createdAt: now,
        updatedAt: now,
        active,
        deletedAt: null,
        config,
      };
      await tx.insert(forms).values(row);
      if (!sandbox) await registerKey(tx, row);
      return;
    }
    if (active) await registerKey(tx, existing);
    await tx
      .update(forms)
      .set({
        config,
        active,
        updatedBy: ctx.userId,
        updatedAt: new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1)),
        ...(command.action === "delete" ? { deletedAt: new Date() } : {}),
      })
      .where(and(eq(forms.organizationId, ctx.orgId), eq(forms.id, existing.id)));
  });
}

async function registerKey(tx: Transaction, row: BookingFormRow) {
  await tx
    .insert(schema.publicEndpointKeys)
    .values({
      keyHash: formKey(row).keyHash,
      organizationId: row.organizationId,
      kind: "calendar_booking",
      targetId: row.id,
    })
    .onConflictDoNothing();
}

export async function bookingInsights(
  ctx: OrgContext,
  ids: string[],
  period: string,
): Promise<BookingStats> {
  if (!ids.length) return emptyBookingStats;
  const days = { week: 7, month: 30, quarter: 90 }[period];
  const since = days
    ? addDays(zonedDay(Date.now(), ctx.orgTimeZone ?? "Europe/Istanbul"), 1 - days)
    : null;
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute<BookingStats>(sql`
      select coalesce(sum(visits),0)::int visits, coalesce(sum(booked),0)::int booked,
        coalesce(sum(rescheduled),0)::int rescheduled, coalesce(sum(cancelled),0)::int cancelled
      from calendar_booking_daily where organization_id = ${ctx.orgId}
        and form_id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
        and (${since}::date is null or day >= ${since}::date)`);
    return rows[0] ?? emptyBookingStats;
  });
}
