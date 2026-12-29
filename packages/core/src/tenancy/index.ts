import { AsyncLocalStorage } from "node:async_hooks";
import { schema } from "@crm/db";
import { and, eq, gt, isNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { buildAccessSnapshot } from "../access/evaluate";
import {
  assertInvitationHolds,
  assertNotOwnAccess,
  assertPersonWithin,
  assertRoleWithin,
  handOverReports,
  loadAccessState,
  withinOwnRights,
} from "../access/rank";
import { bumpAccessVersion, rootRoleId, systemProfileId } from "../access/seed";
import { loadAccessData } from "../access/store";
import { requireUser, type SessionUser, sessionUser } from "../auth";
import { lockBookingCalendar } from "../calendar/booking-lock";
import { getDb, getReservedDb } from "../database";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { isValidTimeZone } from "../format";
import { leaveMail, type MailLeft, waitingMailCounts } from "../mail/leave";
import { assertEntry } from "../security/entry";
import { insertOrganization } from "./create-organization";
import { namesOf, personalFormatOf, userNameFor } from "./personal-settings";
import { assertNotSandbox, sandboxDoor } from "./sandbox";
import type {
  Invitation,
  InvitationPreview,
  Member,
  Organization,
  OrgContext,
  OrgRole,
  Transaction,
} from "./types";
import {
  createInvitationToken,
  emailInput,
  hashInvitationToken,
  roleInput,
  slugInput,
  tokenInput,
  uuidInput,
} from "./validation";
import { leaveShifts } from "./work-calendar";

export {
  type FiscalYearRecord,
  getFiscalYear,
  previewFiscalYear,
  saveFiscalYear,
} from "./fiscal-year";
export {
  getPersonalSettings,
  type NameFormatInput,
  type PersonalFormatInput,
  type PersonalSettings,
  PROFILE_FIELDS,
  type ProfileField,
  personalFormatOf,
  savePersonalFormat,
  savePersonalNames,
  savePersonalProfile,
} from "./personal-settings";
export { assertNotSandbox, isSandbox, productionOf } from "./sandbox";
export {
  deleteMailSignature,
  getMailFont,
  listMailSignatures,
  type MailSignature,
  type MailSignatureInput,
  saveMailFont,
  saveMailSignature,
} from "./signatures";
export type {
  Invitation,
  InvitationPreview,
  Member,
  Organization,
  OrgContext,
  OrgRole,
  Transaction,
} from "./types";
export { createInvitationToken, hashInvitationToken, slugInput } from "./validation";
export {
  type BusinessHours,
  type CompanyCalendar,
  deleteHoliday,
  deleteHolidayList,
  deleteShift,
  getCompanyCalendar,
  getWorkCalendar,
  type Holiday,
  type HolidayList,
  type Shift,
  saveBusinessHours,
  saveHoliday,
  saveHolidayList,
  saveShift,
  shiftOf,
  type WorkCalendar,
} from "./work-calendar";

/**
 * Creates an internal system/worker OrgContext for background tasks and intake triggers (ADR 0013 §3).
 * Intended for internal workers that find instances or process background steps; never grants user rights.
 * It knows no zone: whoever reads or writes records takes `organizationSystemContext`.
 */
export function systemOrgContext(orgId: string, userId = ""): OrgContext {
  return {
    orgId,
    userId,
    orgSlug: "",
    orgName: "",
    role: "admin",
  };
}

/**
 * A system context that reads days, quarters and years as the organization does. Safe inside an
 * open unit of work: it asks on the connection of that one.
 */
export async function organizationSystemContext(orgId: string, userId = ""): Promise<OrgContext> {
  const [row] = await withOrg(systemOrgContext(orgId), (tx) =>
    tx
      .select({
        timeZone: schema.organizations.timeZone,
        fiscalYear: schema.organizations.fiscalYear,
      })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId)),
  );
  if (!row) throw missingOrg();
  return {
    ...systemOrgContext(orgId, userId),
    timeZone: row.timeZone,
    orgTimeZone: row.timeZone,
    ...(row.fiscalYear ? { fiscalYear: row.fiscalYear } : {}),
  };
}

const missingOrg = () => new NotFoundError();
export const pendingInvitation = (now: Date) =>
  and(
    isNull(schema.invitations.acceptedAt),
    isNull(schema.invitations.revokedAt),
    gt(schema.invitations.expiresAt, now),
  );
const orgInput = z.object({ name: z.string().trim().min(1).max(200), slug: slugInput });

function isUniqueViolation(error: unknown, constraint: string): boolean {
  const dbError = error as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  return (
    (dbError.code === "23505" && dbError.constraint === constraint) ||
    (dbError.cause?.code === "23505" && dbError.cause.constraint === constraint)
  );
}

export async function createOrganization(
  user: SessionUser,
  input: { name: string; slug: string },
): Promise<Organization> {
  const values = parseInput(orgInput, input);
  try {
    return await getDb().transaction((tx) => insertOrganization(tx, user, values));
  } catch (error) {
    if (isUniqueViolation(error, "organizations_slug_unique"))
      throw new ValidationError({ slug: ["This slug is already in use."] });
    throw error;
  }
}

/** Without sandboxes: those are reached from their production organization (ADR 0043). */
export async function listOrganizationsForUser(
  userId: string,
): Promise<Array<Organization & { role: OrgRole }>> {
  const id = parseInput(uuidInput, userId);
  const rows = await getDb()
    .select({ org: schema.organizations, role: schema.memberships.role })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(and(eq(schema.memberships.userId, id), isNull(schema.organizations.sandboxOf)))
    .orderBy(schema.organizations.name, schema.organizations.id);
  return rows.map(({ org, role }) => ({ ...org, role: role as OrgRole }));
}

export async function requireOrgContext(headers: Headers, orgSlug: string): Promise<OrgContext> {
  const user = await requireUser(headers);
  if (!slugInput.safeParse(orgSlug).success) throw missingOrg();
  const found = await findContext(eq(schema.organizations.slug, orgSlug), user.id);
  const ctx = found && (await admitted(found, user, headers));
  if (!ctx) throw missingOrg();
  return ctx;
}

/**
 * The context behind a session that is named instead of sent as a cookie, by the same rules as
 * `requireOrgContext`. Null when the session or the membership has ended; throws an
 * `EntryRefusedError` when a policy keeps the person out.
 */
export async function sessionContext(
  headers: Headers,
  sessionId: string,
  orgId: string,
): Promise<OrgContext | null> {
  const user = await sessionUser(sessionId);
  const found = user && (await findContext(eq(schema.organizations.id, orgId), user.id));
  return found ? admitted(found, user, headers) : null;
}

/**
 * The context behind a token of an AI client, by the same rules as a session. The caller has
 * checked the token; `slug` is the organization that the request names.
 */
export async function connectionContext(
  headers: Headers,
  user: SessionUser,
  orgId: string,
  slug: string,
): Promise<OrgContext | null> {
  const found = await findContext(eq(schema.organizations.id, orgId), user.id);
  return found?.ctx.orgSlug === slug ? admitted(found, user, headers) : null;
}

/** The context, once the organization lets the person in; a sandbox also asks its production. */
async function admitted(
  { ctx, secured }: { ctx: OrgContext; secured: boolean },
  user: SessionUser,
  headers: Headers,
): Promise<OrgContext | null> {
  if (ctx.sandboxOf) {
    const production = await sandboxDoor(ctx.orgId, user.id);
    if (!production) return null;
    if (production.secured) await assertEntry(production, user, headers);
  }
  if (secured)
    await assertEntry({ id: ctx.orgId, accessVersion: ctx.accessVersion ?? 0 }, user, headers);
  return ctx;
}

/**
 * The context of a member who is not signed in here, for work that runs with this person's rights
 * later. Null once they are no longer a member.
 */
export async function memberContext(orgId: string, userId: string): Promise<OrgContext | null> {
  return (await findContext(eq(schema.organizations.id, orgId), userId))?.ctx ?? null;
}

async function findContext(
  organization: SQL,
  userId: string,
): Promise<{ ctx: OrgContext; secured: boolean } | null> {
  const [row] = await getDb()
    .select({
      org: schema.organizations,
      role: schema.memberships.role,
      accessVersion: schema.accessVersions.version,
      userTimeZone: schema.users.timeZone,
      dateFormat: schema.users.dateFormat,
      timeFormat: schema.users.timeFormat,
      numberFormat: schema.users.numberFormat,
      nameOrder: schema.users.nameOrder,
      nameSort: schema.users.nameSort,
      distanceUnit: schema.users.distanceUnit,
    })
    .from(schema.organizations)
    .innerJoin(schema.memberships, eq(schema.memberships.organizationId, schema.organizations.id))
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .leftJoin(
      schema.accessVersions,
      eq(schema.accessVersions.organizationId, schema.organizations.id),
    )
    .where(and(organization, eq(schema.memberships.userId, userId)));
  if (!row) return null;
  const ctx: OrgContext = {
    orgId: row.org.id,
    orgSlug: row.org.slug,
    orgName: row.org.name,
    userId,
    role: row.role as OrgRole,
    accessVersion: row.accessVersion ?? null,
    ...(row.org.sandboxOf ? { sandboxOf: row.org.sandboxOf } : {}),
    timeZone: row.userTimeZone ?? row.org.timeZone,
    ...(row.org.fiscalYear ? { fiscalYear: row.org.fiscalYear } : {}),
    orgTimeZone: row.org.timeZone,
    format: personalFormatOf(row),
  };
  return { ctx, secured: row.org.securityRules };
}

const timeZoneInput = z.object({
  timeZone: z.string().refine(isValidTimeZone, "Choose a valid time zone."),
});

/** The organization's own zone, without any personal override. */
export async function getOrganizationTimeZone(orgId: string): Promise<string> {
  const [row] = await getDb()
    .select({ timeZone: schema.organizations.timeZone })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!row) throw missingOrg();
  return row.timeZone;
}

/** Changes the zone every member without a personal one works in. */
export async function setOrganizationTimeZone(
  ctx: OrgContext,
  input: { timeZone: string },
): Promise<void> {
  const { timeZone } = parseInput(timeZoneInput, input);
  await withOrg(ctx, async (tx) => {
    await lockBookingCalendar(tx, ctx.orgId);
    await requireCurrentAdmin(tx, ctx);
    await tx
      .update(schema.organizations)
      .set({ timeZone, updatedAt: new Date() })
      .where(eq(schema.organizations.id, ctx.orgId));
  });
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

const companyDetailsInput = z.object({
  name: z.string().trim().min(1, "Enter the company name.").max(100),
  email: optionalText(254).refine(
    (value) => value === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    "Enter a valid email address.",
  ),
  phone: optionalText(40),
  mobile: optionalText(40),
  fax: optionalText(40),
  website: optionalText(255),
  address: optionalText(500),
});

export type CompanyDetailsInput = z.input<typeof companyDetailsInput>;

/** Company Details of one organization (A6-10): its own name and contact data. */
export interface OrganizationCompanyDetails {
  id: string;
  slug: string;
  name: string;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  fax: string | null;
  website: string | null;
  address: string | null;
}

const companyColumns = {
  id: schema.organizations.id,
  slug: schema.organizations.slug,
  name: schema.organizations.name,
  email: schema.organizations.companyEmail,
  phone: schema.organizations.companyPhone,
  mobile: schema.organizations.companyMobile,
  fax: schema.organizations.companyFax,
  website: schema.organizations.companyWebsite,
  address: schema.organizations.companyAddress,
};

export async function getOrganizationCompanyDetails(
  ctx: OrgContext,
): Promise<OrganizationCompanyDetails> {
  return withOrg(ctx, async (tx) => {
    const [row] = await tx
      .select(companyColumns)
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.orgId));
    if (!row) throw missingOrg();
    return row;
  });
}

/** Administrators only; every value belongs to the caller's organization alone. */
export async function setOrganizationCompanyDetails(
  ctx: OrgContext,
  input: CompanyDetailsInput,
): Promise<OrganizationCompanyDetails> {
  const values = parseInput(companyDetailsInput, input);
  return withOrg(ctx, async (tx) => {
    await requireCurrentAdmin(tx, ctx);
    const [row] = await tx
      .update(schema.organizations)
      .set({
        name: values.name,
        companyEmail: values.email,
        companyPhone: values.phone,
        companyMobile: values.mobile,
        companyFax: values.fax,
        companyWebsite: values.website,
        companyAddress: values.address,
        updatedAt: new Date(),
      })
      .where(eq(schema.organizations.id, ctx.orgId))
      .returning(companyColumns);
    if (!row) throw missingOrg();
    return row;
  });
}

export async function getUserTimeZone(userId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ timeZone: schema.users.timeZone })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return row?.timeZone ?? null;
}

/** Null removes the personal zone, so the organization's applies again. */
export async function setUserTimeZone(userId: string, timeZone: string | null): Promise<void> {
  const value = timeZone === null ? null : parseInput(timeZoneInput, { timeZone }).timeZone;
  await getDb()
    .update(schema.users)
    .set({ timeZone: value, updatedAt: new Date() })
    .where(eq(schema.users.id, userId));
}

type OrgFrame = {
  tx: Transaction;
  orgId: string;
  open: boolean;
  /** Serialises sibling nested calls: they share one connection and one savepoint stack. */
  queue: Promise<unknown>;
  /** Shared with the nested frames: what waits for the end of the whole transaction. */
  after: (() => Promise<void>)[];
};

const orgFrames = new AsyncLocalStorage<OrgFrame>();

/** True while the caller runs inside an open organisation transaction (uncommitted state). */
export function insideOrgTransaction(): boolean {
  return orgFrames.getStore()?.open === true;
}

async function runInFrame<T>(
  tx: Transaction,
  orgId: string,
  work: (tx: Transaction) => Promise<T>,
  after: OrgFrame["after"] = [],
): Promise<T> {
  const frame: OrgFrame = { tx, orgId, open: true, queue: Promise.resolve(), after };
  try {
    return await orgFrames.run(frame, () => work(tx));
  } finally {
    // A stray continuation started inside `work` must never reuse a released connection.
    frame.open = false;
  }
}

/**
 * Runs `work` in an organisation-scoped transaction.
 *
 * Reentrant (MEP-1519): a call made while the same async context already holds an open
 * transaction of the same organisation joins it through a savepoint instead of checking a
 * second connection out of the pool. Holding one pooled connection while waiting for another
 * starves the pool under load and deadlocks every request. A nested failure rolls back only
 * its savepoint; nested writes commit together with the outer transaction.
 */
export async function withOrg<T>(
  ctx: OrgContext,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const outer = orgFrames.getStore();
  if (outer?.open && outer.orgId === ctx.orgId) {
    const turn = outer.queue.then(() =>
      outer.tx.transaction((nested) => runInFrame(nested, ctx.orgId, work, outer.after)),
    );
    outer.queue = turn.catch(() => undefined);
    return turn;
  }
  // A different organisation never shares a connection: `app.org_id` scopes row security.
  return topLevel(getDb(), ctx, work);
}

/**
 * `withOrg` in a transaction of its own on a reserved connection, for work that record writes
 * wait for (ADR 0020). `work` must not wait for a record write.
 */
export function withReservedOrg<T>(
  ctx: OrgContext,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return orgFrames.exit(() => topLevel(getReservedDb(), ctx, work));
}

async function topLevel<T>(
  db: ReturnType<typeof getDb>,
  ctx: OrgContext,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const after: OrgFrame["after"] = [];
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.org_id', ${ctx.orgId}, true)`);
      return runInFrame(tx, ctx.orgId, work, after);
    });
  } finally {
    for (const next of after)
      await orgFrames
        .exit(next)
        .catch((error) => console.error("Work after a transaction failed", error));
  }
}

/**
 * Takes work that must wait until the caller's organisation transaction has released its locks;
 * undefined outside of one. The work also runs after a rollback, because record writes commit on
 * their own (ADR 0020) and their consequences stay due.
 */
export function afterOrgTransaction(): ((work: () => Promise<void>) => void) | undefined {
  const frame = orgFrames.getStore();
  return frame?.open ? (work) => void frame.after.push(work) : undefined;
}

/** Lets `withOrg` calls inside `work` join a transaction the caller opened on another pool. */
export function joinOrgTransaction<T>(
  tx: Transaction,
  orgId: string,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return runInFrame(tx, orgId, work);
}

/**
 * Runs `work` outside the caller's organisation transaction, for follow-up work that must see only
 * committed data and must not hold the caller's connection busy (automation rules).
 */
export function outsideOrg<T>(work: () => Promise<T>): Promise<T> {
  return orgFrames.exit(work);
}

export async function requireCurrentAdmin(tx: Transaction, ctx: OrgContext): Promise<void> {
  const [row] = await tx
    .select({ role: schema.memberships.role })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.organizationId, ctx.orgId),
        eq(schema.memberships.userId, ctx.userId),
      ),
    );
  if (row?.role === "admin") return;
  // ADR 0017 §7.3: a profile with `admin.userManagement` manages members too.
  if (row) {
    const snapshot = buildAccessSnapshot(await loadAccessData(tx, ctx.orgId, ctx.userId));
    if (snapshot.permissions.admin.userManagement) return;
  }
  throw new ForbiddenError(undefined, "permission_denied");
}

async function requireCurrentMember(tx: Transaction, ctx: OrgContext): Promise<void> {
  const [row] = await tx
    .select({ userId: schema.memberships.userId })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.organizationId, ctx.orgId),
        eq(schema.memberships.userId, ctx.userId),
      ),
    );
  if (!row) throw missingOrg();
}

async function lockOrganization(tx: Transaction, ctx: OrgContext): Promise<void> {
  const [row] = await tx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.orgId))
    .for("no key update");
  if (!row) throw missingOrg();
}

/** The context for names in what leaves this application, which no reader's choice may change. */
export function storedNames(ctx: OrgContext): OrgContext {
  return ctx.format?.nameOrder ? { ...ctx, format: { ...ctx.format, nameOrder: null } } : ctx;
}

export async function listMembers(ctx: OrgContext): Promise<Member[]> {
  return withOrg(ctx, async (tx) => {
    await requireCurrentMember(tx, ctx);
    const rows = await tx
      .select({
        userId: schema.users.id,
        name: schema.users.name,
        profile: schema.users.profile,
        email: schema.users.email,
        role: schema.memberships.role,
        joinedAt: schema.memberships.createdAt,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.organizationId, ctx.orgId))
      .orderBy(schema.users.name, schema.users.id);
    const nameOf = userNameFor(ctx.format);
    return rows.map(({ profile, ...row }) => ({
      ...row,
      ...namesOf({ name: row.name, profile }),
      name: nameOf({ name: row.name, profile }),
      role: row.role as OrgRole,
    }));
  });
}

/** Every organization's id, for start-up work of the server process itself. */
export async function listOrganizationIds(): Promise<string[]> {
  const rows = await getDb().select({ id: schema.organizations.id }).from(schema.organizations);
  return rows.map((row) => row.id);
}

/** The member an organization was created by; null for organizations stored without one. */
export async function organizationOwner(orgId: string): Promise<string | null> {
  const [org] = await getDb()
    .select({ ownerUserId: schema.organizations.ownerUserId })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  return org?.ownerUserId ?? null;
}

/** Member ids for a system actor, who is not a member itself. */
export async function listMemberIds(orgId: string): Promise<string[]> {
  return withOrg(systemOrgContext(orgId), async (tx) => {
    const rows = await tx
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, orgId));
    return rows.map((row) => row.userId);
  });
}

/**
 * People who were members and have left: they accepted an invitation and hold no membership.
 * Their records, history and deletions still name them, so names must stay resolvable.
 */
export async function listFormerMembers(
  ctx: OrgContext,
): Promise<{ userId: string; name: string; email: string }[]> {
  return withOrg(ctx, async (tx) => {
    await requireCurrentMember(tx, ctx);
    const rows = await tx
      .selectDistinct({
        userId: schema.users.id,
        name: schema.users.name,
        profile: schema.users.profile,
        email: schema.users.email,
      })
      .from(schema.invitations)
      .innerJoin(schema.users, eq(schema.users.email, schema.invitations.email))
      .leftJoin(
        schema.memberships,
        and(
          eq(schema.memberships.organizationId, schema.invitations.organizationId),
          eq(schema.memberships.userId, schema.users.id),
        ),
      )
      .where(
        and(
          eq(schema.invitations.organizationId, ctx.orgId),
          sql`${schema.invitations.acceptedAt} is not null`,
          isNull(schema.memberships.userId),
        ),
      );
    const nameOf = userNameFor(ctx.format);
    return rows.map(({ profile, ...row }) => ({
      ...row,
      name: nameOf({ name: row.name, profile }),
    }));
  });
}

/** User id → display name for current and former members: the one resolver for showing people. */
export async function userNameMap(ctx: OrgContext): Promise<Map<string, string>> {
  const [former, current] = await Promise.all([listFormerMembers(ctx), listMembers(ctx)]);
  return new Map([...former, ...current].map((user) => [user.userId, user.name]));
}

const memberChangeInput = z.object({ userId: uuidInput, role: roleInput });
const memberIdInput = z.object({ userId: uuidInput });

async function preserveAdmin(tx: Transaction, ctx: OrgContext, targetRole: string): Promise<void> {
  if (targetRole !== "admin") return;
  const [count] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.memberships)
    .where(
      and(eq(schema.memberships.organizationId, ctx.orgId), eq(schema.memberships.role, "admin")),
    );
  if ((count?.total ?? 0) <= 1)
    throw new ConflictError(
      errorText("lastAdministrator", "An organization must have an Administrator."),
    );
}

// The organization owner (ADR 0017 §2) always keeps the Administrator profile and cannot be removed.
async function assertNotOwner(tx: Transaction, ctx: OrgContext, userId: string): Promise<void> {
  const [org] = await tx
    .select({ owner: schema.organizations.ownerUserId })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.orgId));
  if (org?.owner === userId)
    throw new ConflictError(
      errorText("ownerUnchangeable", "The organization owner cannot be changed."),
    );
}

export async function changeMemberRole(
  ctx: OrgContext,
  input: { userId: string; role: OrgRole },
): Promise<void> {
  const values = parseInput(memberChangeInput, input);
  await withOrg(ctx, async (tx) => {
    await lockOrganization(tx, ctx);
    await requireCurrentAdmin(tx, ctx);
    const [target] = await tx
      .select({ role: schema.memberships.role, profile: schema.accessProfiles.kind })
      .from(schema.memberships)
      .leftJoin(
        schema.memberAccess,
        and(
          eq(schema.memberAccess.organizationId, schema.memberships.organizationId),
          eq(schema.memberAccess.userId, schema.memberships.userId),
        ),
      )
      .leftJoin(
        schema.accessProfiles,
        and(
          eq(schema.accessProfiles.organizationId, schema.memberAccess.organizationId),
          eq(schema.accessProfiles.id, schema.memberAccess.profileId),
        ),
      )
      .where(
        and(
          eq(schema.memberships.organizationId, ctx.orgId),
          eq(schema.memberships.userId, values.userId),
        ),
      );
    if (!target) throw new NotFoundError();
    // The profile decides what somebody may do; an earlier version could leave the role behind it.
    const current: OrgRole = target.profile === "administrator" ? "admin" : "member";
    await withinOwnRights(tx, ctx, async (actor, state) => {
      if (target.role !== values.role || current !== values.role) {
        assertNotOwnAccess(actor, values.userId);
        assertPersonWithin(actor, state, values.userId);
      }
      if ((target.role === "admin" || current === "admin") && values.role !== "admin") {
        await assertNotOwner(tx, ctx, values.userId);
        await preserveAdmin(tx, ctx, target.role);
      }
      await tx
        .update(schema.memberships)
        .set({ role: values.role })
        .where(
          and(
            eq(schema.memberships.organizationId, ctx.orgId),
            eq(schema.memberships.userId, values.userId),
          ),
        );
      // Keep the compatibility column and the access profile in step (ADR 0017 §2), only when
      // the admin/member side changes; a custom profile must survive member -> member.
      if (current !== values.role)
        await tx
          .update(schema.memberAccess)
          .set({
            profileId: await systemProfileId(
              tx,
              ctx.orgId,
              values.role === "admin" ? "administrator" : "standard",
            ),
          })
          .where(
            and(
              eq(schema.memberAccess.organizationId, ctx.orgId),
              eq(schema.memberAccess.userId, values.userId),
            ),
          );
    });
    await bumpAccessVersion(tx, ctx.orgId);
  });
}

/** Of each member who has any: how many messages wait to be sent and would never be. */
export async function countWaitingMail(ctx: OrgContext): Promise<Record<string, number>> {
  return withOrg(ctx, async (tx) => {
    await requireCurrentAdmin(tx, ctx);
    return waitingMailCounts(tx, ctx.orgId);
  });
}

/** Answers what became of the member's mail; its files are for the caller to release. */
export async function removeMember(
  ctx: OrgContext,
  /** `reportsTo`: the new manager of those who reported to the member; nobody without one. */
  input: { userId: string; reportsTo?: string | null },
): Promise<MailLeft> {
  const values = parseInput(memberIdInput.extend({ reportsTo: uuidInput.nullish() }), input);
  await assertNotSandbox(ctx.orgId);
  return withOrg(ctx, async (tx) => {
    await lockBookingCalendar(tx, ctx.orgId);
    await lockOrganization(tx, ctx);
    await requireCurrentAdmin(tx, ctx);
    const [target] = await tx
      .select({ role: schema.memberships.role })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, ctx.orgId),
          eq(schema.memberships.userId, values.userId),
        ),
      );
    if (!target) throw new NotFoundError();
    await assertNotOwner(tx, ctx, values.userId);
    await withinOwnRights(tx, ctx, async (actor, state) => {
      if (values.userId !== ctx.userId) assertPersonWithin(actor, state, values.userId);
      const next = values.reportsTo ?? null;
      await handOverReports(tx, ctx.orgId, actor, state, values.userId, next);
    });
    await preserveAdmin(tx, ctx, target.role);
    await bumpAccessVersion(tx, ctx.orgId);
    const mail = await leaveMail(tx, ctx.orgId, values.userId);
    await leaveShifts(tx, ctx.orgId, values.userId);
    await tx
      .delete(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, ctx.orgId),
          eq(schema.memberships.userId, values.userId),
        ),
      );
    return mail;
  });
}

const inviteInput = z.object({
  email: emailInput,
  role: roleInput,
  profileId: uuidInput.optional(),
  roleId: uuidInput.optional(),
});
const invitationColumns = {
  id: schema.invitations.id,
  organizationId: schema.invitations.organizationId,
  email: schema.invitations.email,
  role: schema.invitations.role,
  expiresAt: schema.invitations.expiresAt,
  invitedBy: schema.invitations.invitedBy,
  acceptedAt: schema.invitations.acceptedAt,
  revokedAt: schema.invitations.revokedAt,
  createdAt: schema.invitations.createdAt,
};

function toInvitation(row: {
  id: string;
  organizationId: string;
  email: string;
  role: string;
  expiresAt: Date;
  invitedBy: string;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}): Invitation {
  return {
    id: row.id,
    organizationId: row.organizationId,
    email: row.email,
    role: row.role as OrgRole,
    expiresAt: row.expiresAt,
    invitedBy: row.invitedBy,
    acceptedAt: row.acceptedAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  };
}

export async function createInvitation(
  ctx: OrgContext,
  input: { email: string; role: OrgRole; profileId?: string; roleId?: string },
): Promise<{ invitation: Invitation; token: string }> {
  const values = parseInput(inviteInput, input);
  await assertNotSandbox(ctx.orgId);
  return withOrg(ctx, async (tx) => {
    await lockOrganization(tx, ctx);
    await requireCurrentAdmin(tx, ctx);
    const [member] = await tx
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(
        and(eq(schema.memberships.organizationId, ctx.orgId), eq(schema.users.email, values.email)),
      );
    if (member) throw new ValidationError({ email: ["This email is already a member."] });
    return withinOwnRights(tx, ctx, async (actor, state) => {
      const now = new Date();
      await tx
        .update(schema.invitations)
        .set({ revokedAt: now })
        .where(
          and(
            eq(schema.invitations.organizationId, ctx.orgId),
            eq(schema.invitations.email, values.email),
            pendingInvitation(now),
          ),
        );
      let legacyRole: OrgRole = values.role;
      if (values.profileId) {
        const [profile] = await tx
          .select({ kind: schema.accessProfiles.kind })
          .from(schema.accessProfiles)
          .where(
            and(
              eq(schema.accessProfiles.organizationId, ctx.orgId),
              eq(schema.accessProfiles.id, values.profileId),
            ),
          );
        if (!profile) throw new ValidationError({ profileId: ["Choose an existing profile."] });
        legacyRole = profile.kind === "administrator" ? "admin" : "member";
      }
      if (values.roleId) {
        const [role] = await tx
          .select({ id: schema.accessRoles.id })
          .from(schema.accessRoles)
          .where(
            and(
              eq(schema.accessRoles.organizationId, ctx.orgId),
              eq(schema.accessRoles.id, values.roleId),
            ),
          );
        if (!role) throw new ValidationError({ roleId: ["Choose an existing role."] });
      }
      // Without a choice the person joins the top role, which only administrators may fill.
      const roleId = values.roleId ?? (actor.administrator ? null : actor.snapshot.roleId);
      if (roleId) assertRoleWithin(actor, state.roles, roleId);
      const { token, hash } = createInvitationToken();
      const [row] = await tx
        .insert(schema.invitations)
        .values({
          organizationId: ctx.orgId,
          email: values.email,
          role: legacyRole,
          profileId: values.profileId ?? null,
          roleId,
          tokenHash: hash,
          expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
          invitedBy: ctx.userId,
        })
        .returning(invitationColumns);
      if (!row) throw new Error("Invitation insert returned no row");
      return { invitation: toInvitation(row), token };
    });
  });
}

export async function listInvitations(ctx: OrgContext): Promise<Invitation[]> {
  return withOrg(ctx, async (tx) => {
    await requireCurrentAdmin(tx, ctx);
    const rows = await tx
      .select(invitationColumns)
      .from(schema.invitations)
      .where(and(eq(schema.invitations.organizationId, ctx.orgId), pendingInvitation(new Date())))
      .orderBy(schema.invitations.createdAt, schema.invitations.id);
    return rows.map(toInvitation);
  });
}

export async function revokeInvitation(
  ctx: OrgContext,
  input: { invitationId: string },
): Promise<void> {
  const { invitationId } = parseInput(z.object({ invitationId: uuidInput }), input);
  await withOrg(ctx, async (tx) => {
    await requireCurrentAdmin(tx, ctx);
    const changed = await tx
      .update(schema.invitations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.invitations.organizationId, ctx.orgId),
          eq(schema.invitations.id, invitationId),
          pendingInvitation(new Date()),
        ),
      )
      .returning({ id: schema.invitations.id });
    if (!changed.length) throw new NotFoundError();
  });
}

export async function getInvitationPreview(token: string): Promise<InvitationPreview | null> {
  const value = parseInput(tokenInput, token);
  const [row] = await getDb()
    .select({ invitation: schema.invitations, organizationName: schema.organizations.name })
    .from(schema.invitations)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.invitations.organizationId))
    .where(eq(schema.invitations.tokenHash, hashInvitationToken(value)));
  if (!row) return null;
  const invitation = row.invitation;
  const status = invitation.acceptedAt
    ? "accepted"
    : invitation.revokedAt
      ? "revoked"
      : invitation.expiresAt <= new Date()
        ? "expired"
        : "pending";
  return {
    organizationName: row.organizationName,
    email: invitation.email,
    role: invitation.role as OrgRole,
    status,
  };
}

export async function acceptInvitation(
  user: SessionUser,
  input: { token: string },
): Promise<{ orgSlug: string }> {
  const { token } = parseInput(z.object({ token: tokenInput }), input);
  const hash = hashInvitationToken(token);
  const [candidate] = await getDb()
    .select({
      organizationId: schema.invitations.organizationId,
      orgSlug: schema.organizations.slug,
      orgName: schema.organizations.name,
    })
    .from(schema.invitations)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.invitations.organizationId))
    .where(eq(schema.invitations.tokenHash, hash));
  if (!candidate) throw new NotFoundError();
  const ctx: OrgContext = {
    orgId: candidate.organizationId,
    orgSlug: candidate.orgSlug,
    orgName: candidate.orgName,
    userId: user.id,
    role: "member",
  };
  return withOrg(ctx, async (tx) => {
    await lockOrganization(tx, ctx);
    const [invitation] = await tx
      .select()
      .from(schema.invitations)
      .where(
        and(
          eq(schema.invitations.organizationId, ctx.orgId),
          eq(schema.invitations.tokenHash, hash),
        ),
      )
      .for("update");
    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.revokedAt ||
      invitation.expiresAt <= new Date()
    )
      throw new NotFoundError();
    if (invitation.email !== user.email.toLowerCase()) throw new ForbiddenError();
    const [existing] = await tx
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, ctx.orgId),
          eq(schema.memberships.userId, user.id),
        ),
      );
    if (existing) throw new ConflictError("You are already a member.");
    assertInvitationHolds(await loadAccessState(tx, ctx.orgId), invitation);
    const profileId =
      invitation.profileId ??
      (await systemProfileId(
        tx,
        ctx.orgId,
        invitation.role === "admin" ? "administrator" : "standard",
      ));
    const roleId = invitation.roleId ?? (await rootRoleId(tx, ctx.orgId));
    await tx
      .insert(schema.memberships)
      .values({ organizationId: ctx.orgId, userId: user.id, role: invitation.role });
    await tx
      .insert(schema.memberAccess)
      .values({ organizationId: ctx.orgId, userId: user.id, profileId, roleId });
    await bumpAccessVersion(tx, ctx.orgId);
    await tx
      .update(schema.invitations)
      .set({ acceptedAt: new Date() })
      .where(
        and(
          eq(schema.invitations.organizationId, ctx.orgId),
          eq(schema.invitations.id, invitation.id),
        ),
      );
    return { orgSlug: ctx.orgSlug };
  });
}
