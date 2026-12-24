import { schema } from "@crm/db";
import { and, eq, isNull } from "drizzle-orm";
import type { AuditAction } from "../audit-log/model";
import { recordSettingChanges } from "../audit-log/record-settings";
import { getDb } from "../database";
import { ConflictError, errorText, parseInput, ValidationError } from "../errors";
import { accountRules } from "../security/effective";
import { credentialState, hasFixedPassword, mustChangePassword } from "../security/entry";
import { type PasswordFault, passwordDemands } from "../security/model";
import {
  confirmSecondFactor,
  deleteSecondFactor,
  disableSecondFactor,
  endConnections,
  renewRecoveryCodes,
  secondFactorState,
  startSecondFactor,
} from "../security/second-factor";
import { type OrgContext, systemOrgContext, withOrg } from "../tenancy";
import { uuidInput } from "../tenancy/validation";
import { assertMayReset } from "./admin-reset";
import { isCurrentPassword, type Session, type SessionUser } from "./index";

/** What people do about the security of their own account, whatever organization they are in. */

export type AccountSecurity = {
  secondFactor: { since: string; recoveryCodesLeft: number } | null;
  secondFactorRequired: boolean;
  /** What a new password has to have, beside the limits of the application. */
  passwordDemands: PasswordFault[];
  mustChangePassword: boolean;
};

export async function getAccountSecurity(user: SessionUser): Promise<AccountSecurity> {
  const rules = await accountRules(user.id);
  const password = hasFixedPassword(user.email) ? null : (rules?.password ?? null);
  const state = await credentialState(user.id);
  return {
    secondFactor: await secondFactorState(user.id),
    secondFactorRequired: rules?.secondFactorRequired ?? false,
    passwordDemands: password ? passwordDemands(password) : [],
    mustChangePassword: password !== null && mustChangePassword(state, password, new Date()),
  };
}

async function assertPassword(user: SessionUser, password: string): Promise<void> {
  if (!(await isCurrentPassword(user.id, password)))
    throw new ValidationError({
      password: [errorText("passwordWrong", "The password is wrong.")],
    });
}

/** In the log of every organization the account opens, because it protects all of them. */
async function noteAccountChange(user: SessionUser, action: AuditAction): Promise<void> {
  const orgs = await getDb()
    .select({ id: schema.memberships.organizationId })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(and(eq(schema.memberships.userId, user.id), isNull(schema.organizations.sandboxOf)));
  for (const { id } of orgs)
    await recordSettingChanges(systemOrgContext(id, user.id), [
      { area: "users", action, targetId: user.id, targetName: user.name || user.email },
    ]);
}

/** The secret for the authenticator app. An open session alone is not enough to attach one. */
export async function beginSecondFactor(user: SessionUser, password: string) {
  await assertPassword(user, password);
  return startSecondFactor(user);
}

export async function finishSecondFactor(session: Session, code: string): Promise<string[]> {
  const codes = await confirmSecondFactor(session.user.id, session.sessionId, code);
  await noteAccountChange(session.user, "second_factor_enabled");
  return codes;
}

export async function newRecoveryCodes(
  user: SessionUser,
  password: string,
  code: string,
): Promise<string[]> {
  await assertPassword(user, password);
  return renewRecoveryCodes(user.id, code);
}

export async function turnOffSecondFactor(
  user: SessionUser,
  password: string,
  code: string,
): Promise<void> {
  if ((await accountRules(user.id))?.secondFactorRequired)
    throw new ConflictError(
      errorText("secondFactorKept", "Your organization asks for two-step sign-in, so it stays on."),
    );
  await assertPassword(user, password);
  await disableSecondFactor(user.id, code);
  await noteAccountChange(user, "second_factor_disabled");
}

/**
 * For a person who lost the phone and the recovery codes. The same people may do this who may
 * hand over a reset link: it takes away one of the two locks of the account.
 */
export async function removeSecondFactor(
  ctx: OrgContext,
  input: { userId: string },
): Promise<void> {
  const userId = parseInput(uuidInput, input.userId);
  await withOrg(ctx, async (tx) => {
    const person = await assertMayReset(tx, ctx, userId, {
      own: errorText(
        "secondFactorOwn",
        "Turn off your own two-step sign-in in your account security.",
      ),
      owner: errorText(
        "secondFactorOwner",
        "Nobody else can turn off the two-step sign-in of the organization owner.",
      ),
      higher: errorText("passwordResetHigher", "This person has more rights than you."),
      elsewhere: errorText(
        "secondFactorElsewhere",
        "This account is also used outside this organization, so its two-step sign-in cannot be turned off from here.",
      ),
    });
    const [factor] = await tx
      .select({ confirmedAt: schema.userSecondFactors.confirmedAt })
      .from(schema.userSecondFactors)
      .where(eq(schema.userSecondFactors.userId, userId));
    if (!factor?.confirmedAt)
      throw new ConflictError(
        errorText("secondFactorNone", "This person does not use two-step sign-in."),
      );
    await deleteSecondFactor(tx, userId);
    // Whoever has the phone may still be signed in with it.
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, userId));
    await endConnections(tx, userId);
    await recordSettingChanges(ctx, [
      {
        area: "users",
        action: "second_factor_removed",
        targetId: userId,
        targetName: person.name || person.email,
      },
    ]);
  });
}
