import type { OrgContext } from "@crm/core";
import { audienceChoices } from "@crm/core/audience";
import type { RecordHistoryEvent } from "@crm/core/records";
import type { ShareMember } from "@crm/core/records/record-shares";

/** Puts names beside the ids of a share; a member, role or group that is gone has none. */
export async function withShareNames(
  ctx: OrgContext,
  events: readonly RecordHistoryEvent[],
): Promise<RecordHistoryEvent[]> {
  if (!events.some(({ kind }) => kind === "record_shared" || kind === "record_share_revoked"))
    return [...events];
  const choices = await audienceChoices(ctx);
  const named = (list: unknown) =>
    (Array.isArray(list) ? (list as (ShareMember & { name?: string })[]) : []).map((one) => ({
      ...one,
      name: choices[one.kind]?.find(({ id }) => id === one.id)?.name ?? null,
    }));
  return events.map((event) =>
    event.kind === "record_shared" || event.kind === "record_share_revoked"
      ? {
          ...event,
          payload: { given: named(event.payload?.given), taken: named(event.payload?.taken) },
        }
      : event,
  );
}
