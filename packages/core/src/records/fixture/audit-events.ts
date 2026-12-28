import type { AuditAction } from "../../audit-log/model";
import { newestFirst, type Position } from "../../audit-log/page";
import type { OrgContext } from "../../tenancy/types";
import type { HistoryEventKind } from "../history";
import { isPicklistHistoryModule } from "../picklist-history";
import { bundleOf } from "./made/store";
import { loadedStore, openRecordStore, readyStore } from "./open-store";

/** Links between records are part of the record's own timeline, not changes of a record. */
const ACTIONS: Partial<Record<HistoryEventKind, AuditAction>> = {
  record_created: "created",
  fields_updated: "updated",
  record_deleted: "deleted",
  record_restored: "restored",
  records_merged: "merged",
  record_converted: "converted",
  note_added: "note_added",
  attachment_added: "attachment_added",
  attachment_deleted: "attachment_deleted",
  record_locked: "locked",
  record_unlocked: "unlocked",
  record_shared: "shared",
  record_share_revoked: "share_revoked",
};

export interface RecordAuditEvent {
  id: string;
  occurredAt: string;
  actorId: string;
  actorName: string | null;
  action: AuditAction;
  module: string;
  targetId: string;
  targetName: string | null;
  open: boolean;
}

export interface RecordAuditQuery {
  module: string | null;
  action: AuditAction | null;
  actorId: string | null;
  from: Date | null;
  before: Date | null;
  after: Position | null;
  limit: number;
}

function nameOf(orgId: string, module: string, id: string) {
  const store = loadedStore(orgId)?.modules.get(module);
  const record = store?.records.get(id);
  const field = bundleOf(module)?.displayNameField;
  const name = field && (record ?? store?.deletedRecords?.get(id))?.fields[field];
  return { name: typeof name === "string" && name ? name : null, open: Boolean(record) };
}

/** Changes of every record, newest first, without any access check: the caller decides that. */
export async function recordAuditEvents(
  ctx: OrgContext,
  query: RecordAuditQuery,
): Promise<RecordAuditEvent[]> {
  await openRecordStore(ctx);
  const from = query.from?.toISOString();
  const before = query.before?.toISOString();
  const found = [];
  for (const event of readyStore(ctx, () => new Date())?.history.values() ?? []) {
    const action = ACTIONS[event.kind];
    if (!action || (query.action && action !== query.action)) continue;
    const { module, recordId } = event.stream;
    if (isPicklistHistoryModule(module)) continue;
    if (query.module && module !== query.module) continue;
    if (query.actorId && event.actor.id !== query.actorId) continue;
    if ((from && event.occurredAt < from) || (before && event.occurredAt >= before)) continue;
    const at = { at: event.occurredAt, id: event.id };
    if (query.after && newestFirst(query.after, at) >= 0) continue;
    found.push({ event, action, module, recordId, at });
  }
  return found
    .sort((a, b) => newestFirst(a.at, b.at))
    .slice(0, query.limit)
    .map(({ event, action, module, recordId }) => {
      const target = nameOf(ctx.orgId, module, recordId);
      return {
        id: event.id,
        occurredAt: event.occurredAt,
        actorId: event.actor.id,
        actorName: event.actor.name || null,
        action,
        module,
        targetId: recordId,
        targetName: target.name,
        open: target.open,
      };
    });
}

/** The recycle bin's entries as they are now; `ids` null means all of them. */
export async function deletedRecordNames(
  ctx: OrgContext,
  ids: readonly string[] | null,
): Promise<{ module: string; id: string; recordId: string; name: string }[]> {
  await openRecordStore(ctx);
  const deletions = readyStore(ctx, () => new Date())?.deletions;
  if (!deletions) return [];
  const chosen = ids ? ids.flatMap((id) => deletions.get(id) ?? []) : [...deletions.values()];
  return chosen.map(({ entry: { module, id, recordId, name } }) => ({
    module,
    id,
    recordId,
    name,
  }));
}
