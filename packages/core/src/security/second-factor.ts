import { createHash, hkdfSync, randomBytes } from "node:crypto";
import { schema } from "@crm/db";
import { and, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "../database";
import { parseEnv } from "../env";
import { ConflictError, errorText } from "../errors";
import {
  createAesGcmSecretBox,
  loadSecretBoxKeyRingFromEnv,
  type SecretBox,
} from "../secrets/secret-box";
import type { OrgContext, Transaction } from "../tenancy/types";
import { createTotpSecret, matchTotp, totpUri } from "./totp";

/**
 * The second step of signing in: a code from an authenticator app, or one of ten recovery codes.
 * It belongs to the account. Codes are checked in one transaction that holds the account's row,
 * so neither parallel guesses nor a second use of a code get through.
 */

export const SECOND_FACTOR_LIMITS = { failures: 5, lockMinutes: 15, recoveryCodes: 10 } as const;
const ISSUER = "Arslanlı CRM";
const APP_KEY = "app-secret";
const factors = schema.userSecondFactors;
const recovery = schema.userRecoveryCodes;

/**
 * Sealed with the server's key ring when there is one. Otherwise with a key derived from
 * APP_SECRET, which every installation has: a copy of the database alone reveals no secret.
 */
export function secondFactorBox(env: NodeJS.ProcessEnv = process.env): SecretBox {
  const derived = Buffer.from(
    hkdfSync("sha256", parseEnv(env).APP_SECRET, "", "crm second factor v1", 32),
  );
  if (!env.SECRET_BOX_KEYS?.trim())
    return createAesGcmSecretBox({ keys: new Map([[APP_KEY, derived]]), activeKeyId: APP_KEY });
  const ring = loadSecretBoxKeyRingFromEnv(env);
  return createAesGcmSecretBox({
    keys: new Map([[APP_KEY, derived], ...ring.keys]),
    activeKeyId: ring.activeKeyId,
  });
}
const aad = (userId: string) => ({ organizationId: `user:${userId}`, purpose: "second-factor" });

const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");
/** 80 random bits, so that even the stored hashes are out of reach of guessing. */
function createRecoveryCode(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(randomBytes(16), (byte) => letters[byte & 31]).join("");
  return code.replace(/(.{4})(?=.)/g, "$1-");
}
const plain = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();

async function replaceRecoveryCodes(tx: Transaction, userId: string): Promise<string[]> {
  const codes = Array.from({ length: SECOND_FACTOR_LIMITS.recoveryCodes }, createRecoveryCode);
  await tx.delete(recovery).where(eq(recovery.userId, userId));
  await tx
    .insert(recovery)
    .values(codes.map((code) => ({ userId, codeHash: hashCode(plain(code)) })));
  return codes;
}

export async function hasSecondFactor(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ userId: factors.userId })
    .from(factors)
    .where(and(eq(factors.userId, userId), isNotNull(factors.confirmedAt)));
  return Boolean(row);
}

/** The members of an organization who use two-step sign-in. */
export async function listSecondFactors(ctx: OrgContext): Promise<string[]> {
  const rows = await getDb()
    .select({ userId: factors.userId })
    .from(factors)
    .innerJoin(
      schema.memberships,
      and(
        eq(schema.memberships.userId, factors.userId),
        eq(schema.memberships.organizationId, ctx.orgId),
      ),
    )
    .where(isNotNull(factors.confirmedAt));
  return rows.map(({ userId }) => userId);
}

export async function secondFactorState(
  userId: string,
): Promise<{ since: string; recoveryCodesLeft: number } | null> {
  const db = getDb();
  const [row] = await db.select().from(factors).where(eq(factors.userId, userId));
  if (!row?.confirmedAt) return null;
  const [left] = await db
    .select({ total: count() })
    .from(recovery)
    .where(and(eq(recovery.userId, userId), isNull(recovery.usedAt)));
  return { since: row.confirmedAt.toISOString(), recoveryCodesLeft: left?.total ?? 0 };
}

/** Makes a secret that protects nothing until `confirmSecondFactor` saw a code of it. */
export async function startSecondFactor(user: {
  id: string;
  email: string;
}): Promise<{ secret: string; uri: string }> {
  const secret = createTotpSecret();
  const sealed = secondFactorBox().seal(secret, aad(user.id));
  const [row] = await getDb()
    .insert(factors)
    .values({ userId: user.id, secret: sealed })
    .onConflictDoUpdate({
      target: factors.userId,
      set: { secret: sealed, createdAt: new Date(), lastStep: 0 },
      // Never replaces a secret that is in use.
      setWhere: isNull(factors.confirmedAt),
    })
    .returning({ userId: factors.userId });
  if (!row)
    throw new ConflictError(errorText("secondFactorExists", "Two-step sign-in is already on."));
  return { secret, uri: totpUri(secret, user.email, ISSUER) };
}

export type CodeResult = "ok" | "wrong" | "locked";

/**
 * Checks a code, and with `then` does something in the same transaction once it was right. Every
 * wrong code counts for the account, however it was sent in; five in a row close it for a while.
 */
async function checkCode<T>(
  userId: string,
  input: string,
  state: "confirmed" | "unconfirmed",
  then: (tx: Transaction) => Promise<T>,
  now: Date,
): Promise<{ result: "wrong" | "locked" } | { result: "ok"; value: T }> {
  const code = plain(input);
  return getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(factors).where(eq(factors.userId, userId)).for("update");
    if (!row || Boolean(row.confirmedAt) !== (state === "confirmed")) return { result: "wrong" };
    if (row.lockedUntil && row.lockedUntil > now) return { result: "locked" };
    let accepted = false;
    let step: number | null = null;
    if (/^\d{6}$/.test(code)) {
      const secret = secondFactorBox().open(row.secret, aad(userId));
      step = matchTotp(secret, code, row.lastStep, now);
      accepted = step !== null;
    } else if (state === "confirmed" && /^[A-Z2-9]{16}$/.test(code)) {
      const used = await tx
        .update(recovery)
        .set({ usedAt: now })
        .where(
          and(
            eq(recovery.userId, userId),
            eq(recovery.codeHash, hashCode(code)),
            isNull(recovery.usedAt),
          ),
        )
        .returning({ userId: recovery.userId });
      accepted = used.length === 1;
    }
    if (!accepted) {
      const failures = row.failedAttempts + 1;
      const lock = failures >= SECOND_FACTOR_LIMITS.failures;
      await tx
        .update(factors)
        .set({
          failedAttempts: lock ? 0 : failures,
          lockedUntil: lock
            ? new Date(now.getTime() + SECOND_FACTOR_LIMITS.lockMinutes * 60_000)
            : null,
        })
        .where(eq(factors.userId, userId));
      return { result: lock ? "locked" : "wrong" };
    }
    await tx
      .update(factors)
      .set({ failedAttempts: 0, lockedUntil: null, ...(step === null ? {} : { lastStep: step }) })
      .where(eq(factors.userId, userId));
    return { result: "ok", value: await then(tx) };
  });
}

export async function useSecondFactor(
  userId: string,
  code: string,
  now = new Date(),
): Promise<CodeResult> {
  return (await checkCode(userId, code, "confirmed", async () => undefined, now)).result;
}

const codeRefused = (result: "wrong" | "locked") =>
  new ConflictError(
    result === "locked"
      ? errorText("secondFactorLocked", "Too many wrong codes. Try again in {minutes} minutes.", {
          minutes: SECOND_FACTOR_LIMITS.lockMinutes,
        })
      : errorText("secondFactorWrong", "The code is wrong, or it was used already."),
  );

async function withCode<T>(...input: Parameters<typeof checkCode<T>>): Promise<T> {
  const checked = await checkCode(...input);
  if (checked.result !== "ok") throw codeRefused(checked.result);
  return checked.value;
}

/** Turns it on; the recovery codes are shown this once. Other sessions knew only the password. */
export function confirmSecondFactor(
  userId: string,
  sessionId: string,
  code: string,
  now = new Date(),
): Promise<string[]> {
  return withCode(
    userId,
    code,
    "unconfirmed",
    async (tx) => {
      await tx.update(factors).set({ confirmedAt: now }).where(eq(factors.userId, userId));
      const others = await tx
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(eq(schema.sessions.userId, userId));
      for (const { id } of others)
        if (id !== sessionId) await tx.delete(schema.sessions).where(eq(schema.sessions.id, id));
      await endConnections(tx, userId);
      return replaceRecoveryCodes(tx, userId);
    },
    now,
  );
}

export function renewRecoveryCodes(
  userId: string,
  code: string,
  now = new Date(),
): Promise<string[]> {
  return withCode(userId, code, "confirmed", (tx) => replaceRecoveryCodes(tx, userId), now);
}

export function disableSecondFactor(userId: string, code: string, now = new Date()): Promise<void> {
  return withCode(userId, code, "confirmed", (tx) => deleteSecondFactor(tx, userId), now);
}

/** Ends every connection of an AI client, in all organizations of the person (ADR 0062). */
export async function endConnections(tx: Transaction, userId: string): Promise<void> {
  await tx
    .update(schema.users)
    .set({ connectionsEndedAt: sql`clock_timestamp()` })
    .where(eq(schema.users.id, userId));
}

export async function deleteSecondFactor(tx: Transaction, userId: string): Promise<void> {
  await tx.delete(factors).where(eq(factors.userId, userId));
}
