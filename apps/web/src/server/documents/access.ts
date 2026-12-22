import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { DocumentCapabilities } from "@crm/core/documents";

/** What the actor's profile allows in Documents (ADR 0008 Addendum A). Read on every call. */
export async function documentCapabilities(ctx: OrgContext): Promise<DocumentCapabilities> {
  const snapshot = await getAccessSnapshot(ctx);
  if (snapshot.profileKind === "administrator") {
    return { view: true, createTeamFolder: true, editTeamFolder: true };
  }
  return snapshot.permissions.features.documents;
}
