import { recordSettingChanges } from "@crm/core/audit-log";
import { apiRoute } from "@/lib/api/server";
import { backups } from "@/server/data-admin/backups";

export const dynamic = "force-dynamic";

/** One archive of a backup; the service asks for the administrator profile and an unexpired link. */
export const GET = apiRoute<{ backupId: string; part: string }>(
  async ({ ctx, params }) => {
    const file = await backups.download(ctx, params.backupId, Number(params.part));
    try {
      // Unlike other entries this one comes first: no copy of the data leaves without a trace.
      await recordSettingChanges(ctx, [
        {
          area: "data_backup",
          action: "downloaded",
          targetId: params.backupId,
          targetName: file.fileName,
        },
      ]);
    } catch (error) {
      await file.body.cancel().catch(() => undefined);
      throw error;
    }
    return new Response(file.body, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(file.size),
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { permission: { admin: "dataManagement" }, orgFromQuery: true },
);
