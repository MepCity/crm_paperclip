import { getAccessSnapshot } from "../access";
import type { AccessSnapshot } from "../access/types";
import { ForbiddenError } from "../errors";
import type { OrgContext } from "../tenancy";

/** Only `admin.userManagement` opens the security pages (guess: the reference was not seen). */
export async function requireSecurityAccess(
  ctx: OrgContext,
): Promise<{ administrator: boolean; snapshot: AccessSnapshot }> {
  const snapshot = await getAccessSnapshot(ctx);
  const administrator = snapshot.profileKind === "administrator";
  if (!administrator && !snapshot.permissions.admin.userManagement)
    throw new ForbiddenError(undefined, "permission_denied");
  return { administrator, snapshot };
}
