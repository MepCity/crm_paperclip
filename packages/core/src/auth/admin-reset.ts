import { schema } from "@crm/db";
import { and, count, eq, gt, isNull, lt, ne } from "drizzle-orm";
import { actorIn, loadAccessState, personWithin } from "../access/rank";
import { recordSettingChanges } from "../audit-log/record-settings";
import { getDb } from "../database";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  parseInput,
} from "../errors";
import { type OrgContext, requireCurrentAdmin, systemOrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { createInvitationToken, hashInvitationToken, uuidInput } from "../tenancy/validation";
import { PASSWORD_RESET_TTL_SECONDS } from "./password-reset";

/**
 * Reset links that an administrator creates and hands over (docs/security/password-reset.md).
 * The token never becomes a token of the auth library: only `claimAdminResetLink` can redeem it,
 * so no other way into the library skips the checks at the time of use.
 */

const HOUR_MS = 60 * 60_000;
const KEEP_MS = 30 * 24 * HOUR_MS;
/** Links per hour: for one person, and by one administrator. */
export const ADMIN_RESET_LIMITS = { person: 3, administrator: 10 } as const;

const links = schema.passwordResetLinks;
const open = () => and(isNull(links.usedAt), isNull(links.revokedAt));

type Refusals = Record<"own" | "owner" | "higher" | "elsewhere", ErrorText>;
const LINK_REFUSALS: Refusals = {
  own: errorText("passwordResetOwn", "You cannot create a reset link for yourself."),
  owner: errorText(
    "passwordResetOwner",
    "Nobody else can reset the password of the organization owner.",
  ),
  higher: errorText("passwordResetHigher", "This person has more rights than you."),
  elsewhere: errorText(
    "passwordResetElsewhere",
    "This account is also used outside this organization, so its password cannot be reset from here.",
  ),
};

/**
 * Throws unless `ctx.userId` may help this person back into their account right now. Both rows it
 * depends on are locked, so nobody joins another organization between the check and the end of the
 * transaction.
 */
export async function assertMayReset(
  tx: Transaction,
  ctx: OrgContext,
  userId: string,
  refusals: Refusals = LINK_REFUSALS,
) {
  const [org] = await tx
    .select({ owner: schema.organizations.ownerUserId })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.orgId))
    .for("no key update");
  if (!org) throw new NotFoundError();
  await requireCurrentAdmin(tx, ctx);
  const [person] = await tx
    .select({ name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .innerJoin(
      schema.memberships,
      and(
        eq(schema.memberships.userId, schema.users.id),
        eq(schema.memberships.organizationId, ctx.orgId),
      ),
    )
    .where(eq(schema.users.id, userId))
    .for("update", { of: schema.users });
  // An invited person has no membership yet, and a removed one has none any more.
  if (!person) throw new NotFoundError();
  if (userId === ctx.userId) throw new ConflictError(refusals.own);
  if (userId === org.owner) throw new ForbiddenError(refusals.owner);
  const state = await loadAccessState(tx, ctx.orgId);
  if (!personWithin(actorIn(state, ctx.userId), state, userId))
    throw new ForbiddenError(refusals.higher);
  const [elsewhere] = await tx
    .select({ id: schema.memberships.organizationId })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(
      and(
        eq(schema.memberships.userId, userId),
        ne(schema.memberships.organizationId, ctx.orgId),
        // Every organization has the same people in its sandboxes.
        isNull(schema.organizations.sandboxOf),
      ),
    )
    .limit(1);
  if (elsewhere) throw new ForbiddenError(refusals.elsewhere);
  return person;
}

async function assertWithinLimits(tx: Transaction, ctx: OrgContext, userId: string, now: Date) {
  const since = new Date(now.getTime() - HOUR_MS);
  const issued = async (condition: ReturnType<typeof eq>) => {
    const [row] = await tx
      .select({ total: count() })
      .from(links)
      .where(and(condition, gt(links.createdAt, since)));
    return row?.total ?? 0;
  };
  if (
    (await issued(eq(links.userId, userId))) >= ADMIN_RESET_LIMITS.person ||
    (await issued(eq(links.issuedBy, ctx.userId))) >= ADMIN_RESET_LIMITS.administrator
  )
    throw new ConflictError(
      errorText("passwordResetTooMany", "Too many reset links were created. Try again in an hour."),
    );
}

/**
 * Creates the link's token for a member of the administrator's organization. The password stays
 * as it is until the person uses the link; an earlier link of the person dies.
 */
export async function createAdminResetToken(
  ctx: OrgContext,
  input: { userId: string },
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const userId = parseInput(uuidInput, input.userId);
  return withOrg(ctx, async (tx) => {
    const person = await assertMayReset(tx, ctx, userId);
    await assertWithinLimits(tx, ctx, userId, now);
    await tx.delete(links).where(lt(links.expiresAt, new Date(now.getTime() - KEEP_MS)));
    await tx
      .update(links)
      .set({ revokedAt: now })
      .where(and(eq(links.userId, userId), open()));
    const { token, hash } = createInvitationToken();
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_SECONDS * 1000);
    await tx.insert(links).values({
      organizationId: ctx.orgId,
      userId,
      issuedBy: ctx.userId,
      tokenHash: hash,
      createdAt: now,
      expiresAt,
    });
    // In the same transaction: without its audit entry there is no link.
    await recordSettingChanges(
      ctx,
      [
        {
          area: "users",
          action: "password_link_created",
          targetId: userId,
          targetName: person.name || person.email,
        },
      ],
      now,
    );
    return { token, expiresAt };
  });
}

/**
 * Uses up a handed-over link. Null for a token that is none, "void" for one that must not work
 * (any more), else the person whose password may be set now. The rights of the administrator who
 * created it are checked again: neither may have changed in the meantime.
 */
export async function claimAdminResetLink(
  token: string,
  now = new Date(),
): Promise<{ userId: string } | "void" | null> {
  const [link] = await getDb()
    .select()
    .from(links)
    .where(eq(links.tokenHash, hashInvitationToken(token)));
  if (!link) return null;
  const issuer = systemOrgContext(link.organizationId, link.issuedBy);
  return withOrg(issuer, async (tx) => {
    let person: { name: string; email: string };
    try {
      person = await assertMayReset(tx, issuer, link.userId);
    } catch (error) {
      if (!isAppError(error)) throw error;
      await tx
        .update(links)
        .set({ revokedAt: now })
        .where(and(eq(links.id, link.id), open()));
      return "void";
    }
    const [claimed] = await tx
      .update(links)
      .set({ usedAt: now })
      .where(and(eq(links.id, link.id), open(), gt(links.expiresAt, now)))
      .returning({ userId: links.userId });
    if (!claimed) return "void";
    await recordSettingChanges(
      { ...issuer, userId: link.userId },
      [
        {
          area: "users",
          action: "password_reset",
          targetId: link.userId,
          targetName: person.name || person.email,
        },
      ],
      now,
    );
    return claimed;
  });
}

/** The person a handed-over link is for, without using it up. */
export async function adminResetPerson(token: string): Promise<string | null> {
  const [link] = await getDb()
    .select({ userId: links.userId })
    .from(links)
    .where(and(eq(links.tokenHash, hashInvitationToken(token)), open()));
  return link?.userId ?? null;
}

/** The handed-over links of a person die when the password changes in any way. */
export async function voidAdminResetLinks(userId: string, now = new Date()): Promise<void> {
  await getDb()
    .update(links)
    .set({ revokedAt: now })
    .where(and(eq(links.userId, userId), open()));
}
