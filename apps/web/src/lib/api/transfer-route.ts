import {
  createTransferService,
  listMembers,
  storedNames,
  type TransferService,
  userNameMap,
} from "@crm/core";
import { configures, getAccessSnapshot, isClosedTeamModule } from "@crm/core/access";
import { thresholdCalendar } from "@crm/core/automation";
import { erasedAddresses } from "@crm/core/compliance";
import { createDiskExportFiles, createPostgresTransferStore } from "@crm/core/transfer/storage";
import { assignOwner, getAutomationRules } from "@/lib/automation";
import { loadUserFormat } from "@/lib/format-settings";
import { DEFAULT_TIME_ZONE } from "@/lib/locale";
import { getRecordService } from "@/lib/records";
import { operationPermission } from "./route-permissions";
import { apiRoute } from "./server";
import { transferLocale } from "./transfer-locale";
import { assertTransferPermission } from "./transfer-permission";
import type { TransferOperation } from "./wire/transfer";

const globalForTransfer = globalThis as { __crmTransferService?: TransferService };

/** The files of finished exports, next to the attachments. */
export const exportFiles = createDiskExportFiles();

/** One service per process: only files that wait for their import live in its memory. */
export function getTransferService(): TransferService {
  globalForTransfer.__crmTransferService ??= createTransferService({
    store: createPostgresTransferStore(),
    files: exportFiles,
    userNames: (ctx) => userNameMap(storedNames(ctx)),
    records: (ctx, way) =>
      getRecordService(ctx, {
        background: true,
        layoutRules: false,
        ...(way === "export" ? { channel: way } : {}),
        ...(way === "import" || way === "quiet_import" ? { source: "import" } : {}),
        ...(way === "quiet_import" ? { automation: false } : {}),
      }),
    assignOwner,
    erasedAddresses,
    thresholdCalendar: (ctx) => thresholdCalendar(ctx.orgId),
    assignmentRules: (ctx, module) => getAutomationRules().activeAssignments(ctx, module),
    authorize: assertTransferPermission,
    canManageAll: async (ctx) => {
      const snapshot = await getAccessSnapshot(ctx);
      return snapshot.profileKind === "administrator" || snapshot.permissions.admin.dataManagement;
    },
    seesJobs: async (ctx) => {
      const snapshot = await getAccessSnapshot(ctx);
      return (module, createdBy) =>
        !snapshot.teamModules?.has(module) ||
        (!isClosedTeamModule(snapshot, module) &&
          (createdBy === ctx.userId || configures(snapshot, module)));
    },
    locale: transferLocale,
    timeZone: (ctx) => ctx.timeZone ?? DEFAULT_TIME_ZONE,
    numberFormat: (ctx) => loadUserFormat(ctx),
    listActors: async (ctx) =>
      (await listMembers(storedNames(ctx))).map((member) => ({
        id: member.userId,
        name: member.name,
      })),
  });
  return globalForTransfer.__crmTransferService;
}

/** Binds a transfer operation to the authenticated, organization-scoped service. */
export function transferRoute(
  operation: TransferOperation,
  options: { orgFromQuery?: boolean } = {},
) {
  return apiRoute<Record<string, string>>((input) => operation.run(getTransferService(), input), {
    ...options,
    permission: operationPermission(operation.method, operation.path),
  });
}
