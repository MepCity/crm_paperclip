import type { RecordStoreChanges } from "@crm/db/record-store";
import type { OrgTransaction } from "@crm/db/tenancy";
import { RELATED_ACTIVITIES } from "./record-activity";

export function removedReminderActivities(deletes: RecordStoreChanges["deletes"]) {
  return deletes.filter(({ kind, module }) => kind === "record" && RELATED_ACTIVITIES.has(module));
}

export async function clearActivityReminders(
  tx: OrgTransaction,
  orgId: string,
  activities: ReturnType<typeof removedReminderActivities>,
): Promise<void> {
  const modules = activities.map(({ module }) => module);
  const ids = activities.map(({ key }) => key);
  await tx.query(
    `DELETE FROM activity_reminders AS reminder
     USING unnest($2::text[], $3::text[]) AS gone(module, id)
     WHERE reminder.organization_id = $1 AND reminder.record_module = gone.module
       AND reminder.record_id = gone.id`,
    [orgId, modules, ids],
  );
  await tx.query("SELECT public.clear_removed_activity_notices($1::text[], $2::text[])", [
    modules,
    ids,
  ]);
}
