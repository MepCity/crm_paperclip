import { getAccessSnapshot } from "../access/context";
import { ForbiddenError } from "../errors";
import type { OrgContext } from "../tenancy/types";

/** Whether this person may write and run functions: administrators only. */
export async function isFunctionAdmin(ctx: OrgContext): Promise<boolean> {
  return (await getAccessSnapshot(ctx)).profileKind === "administrator";
}

export async function requireFunctionAdmin(ctx: OrgContext): Promise<void> {
  if (!(await isFunctionAdmin(ctx))) throw new ForbiddenError();
}
