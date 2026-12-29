import { currentAccessSnapshot } from "../access/context";
import type { AccessSnapshot } from "../access/types";
import { NotFoundError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import type { MailAsked, MailRight } from "./recipient-policy";

/** Whether the profile gives the right; without a module any one will do. */
export function holdsMailRight(
  { profileKind, permissions }: Pick<AccessSnapshot, "profileKind" | "permissions">,
  { kind, module }: MailRight,
): boolean {
  if (kind === "none" || profileKind === "administrator") return true;
  const allowed: readonly string[] =
    kind === "mass_email" ? permissions.email.mass : permissions.email.send;
  return module === null ? allowed.length > 0 : allowed.includes(module);
}

/** Whether the writer has the right now, however long ago the mail was asked for. */
export async function writerMay(
  organizationId: string,
  { userId, right }: NonNullable<MailAsked["writer"]>,
): Promise<boolean> {
  if (right.kind === "none") return true;
  const organization = { orgId: organizationId, orgSlug: "", orgName: "" };
  const ctx: OrgContext = { ...organization, userId, role: "member" };
  try {
    return holdsMailRight(await currentAccessSnapshot(ctx), right);
  } catch (error) {
    // No member any more.
    if (error instanceof NotFoundError) return false;
    throw error;
  }
}
