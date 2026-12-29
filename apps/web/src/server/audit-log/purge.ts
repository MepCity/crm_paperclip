import type { OrgContext } from "@crm/core";
import type { PurgedRecord } from "@crm/core/records";
import { isPicklistHistoryModule } from "@crm/core/records/picklist-history";
import { getTransferService } from "@/lib/api/transfer-route";
import { noteSettingList } from "./record";

/**
 * Deletes for good and notes every record by the name it had, those that went with another one
 * too. Export files that may still hold the records go as well.
 */
export async function notingPurge(
  ctx: OrgContext,
  purge: () => Promise<readonly PurgedRecord[]>,
): Promise<void> {
  const gone = await purge();
  await noteSettingList(
    ctx,
    gone
      // The history of a picklist has no entries in the log that would need a name.
      .filter(({ module }) => !isPicklistHistoryModule(module))
      .map(({ module, recordId, name }) => ({
        area: "recycle_bin" as const,
        action: "purged" as const,
        module,
        targetId: recordId,
        targetName: name,
      })),
  );
  // The records are gone for good by now: an error here must not say that they are not.
  await getTransferService()
    .eraseExportFiles(ctx, [...new Set(gone.map(({ module }) => module))])
    .catch((error) => console.error("Export files of deleted records remain", error));
}
