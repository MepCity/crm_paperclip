import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { createTeamspaces, type Teamspaces } from "@crm/core/teamspaces";
import { permissionAllows } from "./access/route-permission";

let teamspaces: Teamspaces | undefined;

export const managesTeamspaces = async (ctx: OrgContext): Promise<boolean> =>
  permissionAllows(await getAccessSnapshot(ctx), { admin: "manageTeamspace" });

export const getTeamspaces = (): Teamspaces =>
  (teamspaces ??= createTeamspaces({ isManager: managesTeamspaces }));
