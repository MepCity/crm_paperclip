import { can, canOnRecord, levelAllows } from "../access/evaluate";
import type { AccessSnapshot } from "../access/types";
import { ForbiddenError } from "../errors";
import { recordTerritories } from "./access-policy";
import type { RecordData, RecordService } from "./contract";
import { listedAccess } from "./deal-team";

/** Whether the viewer may change a record that the access-bound record service returned. */
export function recordEditable(
  snapshot: AccessSnapshot,
  module: string,
  record: RecordData,
): boolean {
  if (!can(snapshot, module, "edit")) return false;
  // The service knows more than the shown fields do: a hidden owner, the territories, the team.
  if (record.$access) return levelAllows(record.$access, "edit");
  const owner = record.fields.Owner;
  const ownerId =
    typeof owner === "string"
      ? owner
      : owner && typeof owner === "object" && "id" in owner && typeof owner.id === "string"
        ? owner.id
        : undefined;
  return canOnRecord(
    snapshot,
    module,
    "edit",
    ownerId,
    recordTerritories(module, record.fields),
    listedAccess(module, record.fields, snapshot.userId) ?? undefined,
  );
}

/**
 * Shared guard for services that act on a record they only hold an id for (cadence enrollment
 * actions, sub-resources): the caller must be able to read the record (404 otherwise, via the
 * access-bound record service) and edit it (403 `permission_denied`).
 */
export async function assertRecordEditable(
  access: { accessSnapshot: AccessSnapshot; recordService: RecordService },
  module: string,
  recordId: string,
): Promise<void> {
  const record = await access.recordService.get(module, recordId);
  if (!recordEditable(access.accessSnapshot, module, record))
    throw new ForbiddenError("User does not have write access to record", "permission_denied");
}
