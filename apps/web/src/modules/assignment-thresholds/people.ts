import type { OrgContext } from "@crm/core";
import { listMemberAccess, listProfiles, listRoles } from "@crm/core/access";
import { isAppError } from "@crm/core/errors";
import { loadUsers } from "@/modules/automation-rules/load";

export interface Person {
  id: string;
  name: string;
  email?: string;
  role?: string;
  profile?: string;
}

/** The members; role, address and profile only for those who may manage users. */
export async function loadPeople(ctx: OrgContext): Promise<Person[]> {
  const people = await loadUsers(ctx);
  const [access, roles, profiles] = await Promise.all([
    listMemberAccess(ctx),
    listRoles(ctx),
    listProfiles(ctx),
  ]).catch((error: unknown) => {
    if (isAppError(error)) return [[], [], []] as const;
    throw error;
  });
  return people.map((person) => {
    const own = access.find(({ userId }) => userId === person.id);
    return {
      ...person,
      email: own?.email,
      role: roles.find(({ id }) => id === own?.roleId)?.name,
      profile: profiles.find(({ id }) => id === own?.profileId)?.name,
    };
  });
}
