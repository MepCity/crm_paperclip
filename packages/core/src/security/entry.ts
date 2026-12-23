import { schema } from "@crm/db";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { DEV_ADMIN_EMAIL, isDevLoginEnabled } from "../auth/dev-login";
import { getDb } from "../database";
import { EntryRefusedError } from "../errors";
import { clientAddress } from "../http/client-ip";
import { isAddressAllowed } from "./addresses";
import { accountRules, rulesFor } from "./effective";
import type { PasswordRules, SessionRules } from "./model";

const DAY_MS = 24 * 60 * 60_000;

/** The local development account keeps its published password (`auth/dev-login.ts`). */
export const hasFixedPassword = (email: string, env: NodeJS.ProcessEnv = process.env) =>
  email === DEV_ADMIN_EMAIL && isDevLoginEnabled(env);

export type PasswordState = { changedAt: Date | null; weak: boolean };
export function mustChangePassword(state: PasswordState, rules: PasswordRules, now: Date) {
  if (state.weak) return true;
  return (
    rules.maxAgeDays > 0 &&
    state.changedAt !== null &&
    now.getTime() - state.changedAt.getTime() > rules.maxAgeDays * DAY_MS
  );
}

/** Password and second factor of an account, as far as entering an organization needs them. */
export async function credentialState(
  userId: string,
): Promise<PasswordState & { secondFactor: boolean }> {
  const [row] = await getDb()
    .select({
      changedAt: schema.accounts.passwordChangedAt,
      weak: schema.accounts.passwordWeak,
      secondFactor: sql<boolean>`${schema.userSecondFactors.userId} IS NOT NULL`,
    })
    .from(schema.accounts)
    .leftJoin(
      schema.userSecondFactors,
      and(
        eq(schema.userSecondFactors.userId, schema.accounts.userId),
        isNotNull(schema.userSecondFactors.confirmedAt),
      ),
    )
    .where(and(eq(schema.accounts.userId, userId), isNotNull(schema.accounts.password)));
  return row ?? { changedAt: null, weak: false, secondFactor: false };
}

/**
 * Throws unless the organization's policies let this member in with this request. Every page,
 * action and API route passes here, because all of them need the organization's context.
 */
export async function assertEntry(
  org: { id: string; accessVersion: number },
  user: { id: string; email: string },
  headers: Headers,
  now = new Date(),
): Promise<void> {
  const rules = await rulesFor(org.id, user.id, org.accessVersion);
  if (rules.addresses?.length && !isAddressAllowed(clientAddress(headers), rules.addresses))
    throw new EntryRefusedError("address_not_allowed");
  const password = hasFixedPassword(user.email) ? undefined : rules.password;
  if (!rules.secondFactor?.required && !password) return;
  const state = await credentialState(user.id);
  if (rules.secondFactor?.required && !state.secondFactor)
    throw new EntryRefusedError("second_factor_required");
  if (password && mustChangePassword(state, password, now))
    throw new EntryRefusedError("password_change_required");
}

/** When a session ends by itself after nobody used it; null without such a rule. */
export function idleEnd(
  session: { createdAt: Date; lastSeenAt: Date | null },
  rules: SessionRules,
  since: Date | null,
): Date | null {
  if (!rules.idleMinutes) return null;
  const last = Math.max(
    session.createdAt.getTime(),
    session.lastSeenAt?.getTime() ?? 0,
    since?.getTime() ?? 0,
  );
  return new Date(last + rules.idleMinutes * 60_000);
}

/**
 * Whether a session is over by the rules of any organization of its owner. The rules are read
 * with every request, so a stricter one also ends sessions that began before it.
 */
export async function isSessionOver(
  sessionId: string,
  userId: string,
  now = new Date(),
): Promise<boolean> {
  const account = await accountRules(userId);
  if (!account) return false;
  const { maxDays, idleMinutes, maxSessions } = account.session;
  if (!maxDays && !idleMinutes && !maxSessions) return false;
  const [row] = await getDb()
    .select({
      createdAt: schema.sessions.createdAt,
      lastSeenAt: schema.sessions.lastSeenAt,
      // Named in full: inside one table's query the builder would write bare column names.
      newer: sql<number>`(SELECT count(*)::int FROM sessions other
        WHERE other.user_id = sessions.user_id AND other.expires_at > now()
          AND (other.created_at, other.id) > (sessions.created_at, sessions.id))`,
    })
    .from(schema.sessions)
    .where(eq(schema.sessions.id, sessionId));
  if (!row) return true;
  if (maxDays && now.getTime() - row.createdAt.getTime() > maxDays * DAY_MS) return true;
  const end = idleEnd(row, account.session, account.sessionSince);
  if (end && now > end) return true;
  // The newest sessions stay: whoever signs in on a new device is not refused.
  return Boolean(maxSessions && row.newer >= maxSessions);
}

/** Minutes without use after which this account is signed out, or null. */
export async function idleLimit(userId: string): Promise<number | null> {
  return (await accountRules(userId))?.session.idleMinutes ?? null;
}

/** Notes that somebody is sitting at the screen of this session. */
export async function noteActivity(sessionId: string, now = new Date()): Promise<void> {
  await getDb()
    .update(schema.sessions)
    .set({ lastSeenAt: now })
    .where(eq(schema.sessions.id, sessionId));
}
