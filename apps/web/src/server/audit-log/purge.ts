import type { OrgContext } from "@crm/core";
import { deletedRecordNames } from "@crm/core/audit-log/deleted-names";
import { getTransferService } from "@/lib/api/transfer-route";
import { noteSettings } from "./record";

/**
 * Deletes for good and notes every record by the name it had; nothing keeps that name afterwards.
 * `ids` null means the whole recycle bin. Export files that may still hold the records go as well.
 */
export async function notingPurge(
  ctx: OrgContext,
  ids: readonly string[] | null,
  purge: () => Promise<unknown>,
): Promise<void> {
  const before = await deletedRecordNames(ctx, ids);
  await purge();
  // Only what is really gone: emptying leaves the entries the caller may not see.
  const left = new Set((await deletedRecordNames(ctx, ids)).map((record) => record.id));
  const gone = before.filter((record) => !left.has(record.id));
  await noteSettings(
    ctx,
    ...gone.map(({ module, id, name }) => ({
      area: "recycle_bin" as const,
      action: "purged" as const,
      module,
      targetId: id,
      targetName: name,
    })),
  );
  // The records are gone for good by now: an error here must not say that they are not.
  await getTransferService()
    .eraseExportFiles(ctx, [...new Set(gone.map(({ module }) => module))])
    .catch((error) => console.error("Export files of deleted records remain", error));
}
