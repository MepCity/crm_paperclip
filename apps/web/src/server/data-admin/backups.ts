import { getOrganizationTimeZone, listMemberIds, storedNames, userNameMap } from "@crm/core";
import { LocalDiskBlobStore } from "@crm/core/attachments";
import { type BackupDeps, createBackupService } from "@crm/core/data-admin";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { transferLocale } from "@/lib/api/transfer-locale";
import { getCustomizationCoordinator } from "@/lib/customization";
import { jobQueue } from "@/server/automation/queue";

/** What a backup reads, and how its headings and values are written. */
export const backupSource: BackupDeps["source"] = async (ctx) => {
  const [locale, names, timeZone] = await Promise.all([
    transferLocale(ctx),
    userNameMap(storedNames(ctx)),
    getOrganizationTimeZone(ctx.orgId),
  ]);
  return {
    ctx,
    // The system reads: a backup holds every record, field and owner.
    records: createFixtureRecordService(ctx, {
      system: true,
      actorName: "Backup",
      schema: getCustomizationCoordinator(),
      listMemberIds: () => listMemberIds(ctx.orgId),
    }),
    blobs: new LocalDiskBlobStore(),
    exportContext: {
      locale,
      timeZone,
      actors: [...names].map(([id, name]) => ({ id, name })),
    },
  };
};

/** The backups of every organization; the application's worker writes them. */
export const backups = createBackupService({ jobQueue, source: backupSource });
