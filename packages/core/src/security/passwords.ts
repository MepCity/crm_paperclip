import { schema } from "@crm/db";
import { and, desc, eq, isNotNull, notInArray } from "drizzle-orm";
import { getDb } from "../database";
import { accountRules } from "./effective";
import { hasFixedPassword } from "./entry";
import { type PasswordFault, type PasswordRules, passwordFaults } from "./model";

type Verify = (input: { hash: string; password: string }) => Promise<boolean>;

const credential = (userId: string) =>
  and(eq(schema.accounts.userId, userId), isNotNull(schema.accounts.password));

async function currentHash(userId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ hash: schema.accounts.password })
    .from(schema.accounts)
    .where(credential(userId));
  return row?.hash ?? null;
}

/**
 * How many passwords, the present one included, may not be chosen. A password that expires has to
 * be replaced by another one, or the rule would mean nothing.
 */
const remembered = (rules: PasswordRules) => Math.max(rules.history, rules.maxAgeDays > 0 ? 1 : 0);

/** The rules a new password of this person breaks, and what to keep once it is stored. */
export async function checkNewPassword(
  user: { id: string; email: string },
  password: string,
  verify: Verify,
): Promise<{ faults: PasswordFault[]; stored: () => Promise<void> }> {
  const rules = hasFixedPassword(user.email) ? null : (await accountRules(user.id))?.password;
  if (!rules) return { faults: [], stored: async () => undefined };
  const faults = passwordFaults(password, rules);
  const depth = remembered(rules);
  const hash = await currentHash(user.id);
  if (!faults.length && depth) {
    const earlier = await getDb()
      .select({ hash: schema.passwordHistory.passwordHash })
      .from(schema.passwordHistory)
      .where(eq(schema.passwordHistory.userId, user.id))
      .orderBy(desc(schema.passwordHistory.createdAt))
      .limit(depth - 1);
    for (const old of [...(hash ? [hash] : []), ...earlier.map((row) => row.hash)])
      if (await verify({ hash: old, password })) {
        faults.push({ rule: "history", value: depth });
        break;
      }
  }
  return {
    faults,
    stored: async () => {
      if (!hash || depth < 2) return;
      const db = getDb();
      await db
        .insert(schema.passwordHistory)
        .values({ userId: user.id, passwordHash: hash })
        .onConflictDoNothing();
      const kept = db
        .select({ hash: schema.passwordHistory.passwordHash })
        .from(schema.passwordHistory)
        .where(eq(schema.passwordHistory.userId, user.id))
        .orderBy(desc(schema.passwordHistory.createdAt))
        .limit(depth - 1);
      await db
        .delete(schema.passwordHistory)
        .where(
          and(
            eq(schema.passwordHistory.userId, user.id),
            notInArray(schema.passwordHistory.passwordHash, kept),
          ),
        );
    },
  };
}

/**
 * Notes whether a password that was just accepted meets the rules. Only at this moment is it
 * known; a stored hash does not tell.
 */
export async function notePasswordStrength(email: string, password: string): Promise<void> {
  if (hasFixedPassword(email)) return;
  const db = getDb();
  const [user] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, email));
  const rules = user && (await accountRules(user.id))?.password;
  if (!rules) return;
  const weak = passwordFaults(password, rules).length > 0;
  await db.update(schema.accounts).set({ passwordWeak: weak }).where(credential(user.id));
}
