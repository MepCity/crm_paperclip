import { NotFoundError, type OrgContext, withOrg } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { accessApproverDirectory } from "@crm/core/approvals/directory";
import { audienceChoices } from "@crm/core/audience";
import type { AudienceChoice } from "@crm/core/audience/model";
import { getNotificationService } from "@crm/core/notifications";
import type { ModuleApiName } from "@crm/core/records";
import type {
  RecordShareInfo,
  RecordShareInput,
  ShareKind,
  ShareMember,
} from "@crm/core/records/record-shares";
import type { SharerAccess } from "@crm/core/records/sharer-access";
import { pickableUserIds } from "./access/pickable-users";
import { getRecordService } from "./records";

/** The rights of another member; null for somebody who has left the organization. */
export const memberSnapshot: SharerAccess = async (ctx, userId) => {
  try {
    return await getAccessSnapshot({ ...ctx, userId });
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
};

export interface SharingAnswer extends RecordShareInfo {
  /** Whom the record can be shared with; null for a reader who may not share it. */
  people: Record<ShareKind, readonly AudienceChoice[]> | null;
}

export async function sharingInformation(
  ctx: OrgContext,
  module: ModuleApiName,
  id: string,
): Promise<SharingAnswer> {
  const info = await getRecordService(ctx).sharing.info(module, id);
  if (info.refusal) return { ...info, people: null };
  const [{ user, role, group }, pickable] = await Promise.all([
    audienceChoices(ctx),
    pickableUserIds(ctx),
  ]);
  // Whoever has the record already stays in the list, or the dialog would drop them.
  const has = new Set(info.share?.entries.map(({ id: subject }) => subject));
  const people = pickable ? user.filter((one) => pickable.has(one.id) || has.has(one.id)) : user;
  return { ...info, people: { user: people, role, group } };
}

/** Everybody behind the names of a share, without repetitions. */
async function usersOf(ctx: OrgContext, members: readonly ShareMember[]): Promise<string[]> {
  const ids = (kind: ShareKind) => members.flatMap((one) => (one.kind === kind ? [one.id] : []));
  return withOrg(ctx, async (tx) => [
    ...new Set([
      ...ids("user"),
      ...(await accessApproverDirectory.roleMembers(tx, ctx.orgId, ids("role"))),
      ...(await accessApproverDirectory.groupMembers(tx, ctx.orgId, ids("group"))),
    ]),
  ]);
}

/** Only people who did not have the record before hear of it, and only when it is asked for. */
export async function shareRecord(
  ctx: OrgContext,
  module: ModuleApiName,
  id: string,
  input: RecordShareInput,
  notify: boolean,
): Promise<SharingAnswer> {
  const records = getRecordService(ctx);
  const { added } = await records.sharing.save(module, id, input);
  if (notify && added.length)
    try {
      const recipients = await usersOf(ctx, added);
      // No name of the record: a person whose profile closes the module must not learn it.
      await withOrg(ctx, (tx) =>
        getNotificationService().notify(tx, ctx.orgId, {
          recipients,
          kind: "record_shared",
          subject: { recordModule: module, recordId: id },
          actorUserId: ctx.userId,
        }),
      );
    } catch (error) {
      // The record is shared already; a missing notice must not look like a refusal.
      console.error("Notice of a shared record failed", error);
    }
  return sharingInformation(ctx, module, id);
}
