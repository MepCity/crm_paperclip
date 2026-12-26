import { listMembers, type OrgContext, storedNames } from "@crm/core";
import { can, currentAccessSnapshot } from "@crm/core/access";
import { ForbiddenError } from "@crm/core/errors";
import { isPicklistHistoryModule } from "@crm/core/records";
import type { TransferAction, TransferModule } from "@crm/core/transfer/types";
import { getRecordService } from "@/lib/records";

/** The import/export module lists and module actions are checked against current membership. */
export async function assertTransferPermission(
  ctx: OrgContext,
  module: TransferModule,
  action: TransferAction,
): Promise<void> {
  const members = await listMembers(storedNames(ctx));
  if (!members.some((member) => member.userId === ctx.userId)) throw new ForbiddenError();
  const snapshot = await currentAccessSnapshot(ctx);
  if (snapshot.profileKind === "administrator") return;
  const lists = snapshot.permissions;
  if (isPicklistHistoryModule(module)) {
    const parent = (await getRecordService(ctx).getModule(module)).picklistHistory?.parent;
    const allowed =
      parent &&
      (action === "export"
        ? can(snapshot, parent, "view") && lists.exportModules.some((name) => name === parent)
        : lists.admin.dataManagement &&
          can(snapshot, parent, "edit") &&
          lists.importModules.some((name) => name === parent));
    if (!allowed) throw new ForbiddenError(undefined, "permission_denied");
    return;
  }
  if (module === "Notes") {
    // Notes follow their own profile switches; importing also needs an import right somewhere.
    const notes = lists.features.notes;
    const may =
      action === "delete"
        ? notes.delete || lists.admin.dataManagement
        : action !== "export" &&
          lists.importModules.length > 0 &&
          notes.view &&
          (action === "read" || (action === "create" ? notes.create : notes.edit));
    if (!may) throw new ForbiddenError(undefined, "permission_denied");
    return;
  }
  const listed = (names: readonly string[]) => names.includes(module);
  const allowed =
    action === "export"
      ? can(snapshot, module, "view") && listed(lists.exportModules)
      : action === "read"
        ? can(snapshot, module, "view") && listed(lists.importModules)
        : action === "create"
          ? can(snapshot, module, "create") && listed(lists.importModules)
          : action === "update"
            ? can(snapshot, module, "edit") && listed(lists.importModules)
            : can(snapshot, module, "delete") || lists.admin.dataManagement;
  if (!allowed) throw new ForbiddenError(undefined, "permission_denied");
}
