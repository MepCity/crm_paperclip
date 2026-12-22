import { listMembers, type OrgContext } from "@crm/core";
import { listRoleNames } from "@crm/core/access";

export interface ShareSubject {
  id: string;
  name: string;
}
/** Whom somebody can share a view or a dashboard with; the owner sees it anyway. */
export interface ShareSubjects {
  users: ShareSubject[];
  roles: ShareSubject[];
}

export async function shareSubjects(ctx: OrgContext): Promise<ShareSubjects> {
  const [members, roles] = await Promise.all([listMembers(ctx), listRoleNames(ctx)]);
  return {
    users: members
      .filter((member) => member.userId !== ctx.userId)
      .map((member) => ({ id: member.userId, name: member.name })),
    roles,
  };
}
