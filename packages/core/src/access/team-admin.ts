import { sql } from "drizzle-orm";
import { z } from "zod";
import { configures } from "../access-gate";
import { type Row, rowsOf } from "../approvals/shared";
import { parse } from "../automation/validate";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { DEFAULT_TEAMSPACE } from "../teamspaces/model";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { compareText } from "../text";
import { MANAGED_SYSTEM_FIELDS } from "./catalogue";
import { getAccessSnapshot } from "./context";
import { isClosedTeamModule } from "./evaluate";
import { bumpAccessVersion } from "./seed";
import {
  readTeamProfiles,
  settledActions,
  TEAM_LIMITS,
  TEAM_PROFILES,
  type TeamProfile,
  type TeamProfileSettings,
  type TeamProfiles,
  teamProfileSettingsSchema,
} from "./team-model";
import { teamspacePeople } from "./team-people";

export interface TeamMember {
  userId: string;
  name: string;
  email: string;
  profile: TeamProfile;
  /** False for somebody outside the teamspace, who for now cannot open the module. */
  inTeamspace: boolean;
}
export interface TeamModuleSettings {
  module: string;
  teamspaceId: string;
  revision: number;
  profiles: TeamProfiles;
  members: TeamMember[];
}

const missing = () => new NotFoundError(errorText("moduleNotFound", "Module not found."));
const profileSchema = z.enum(TEAM_PROFILES);
const usersSchema = z.array(z.uuid()).min(1).max(TEAM_LIMITS.users);

/** The stored team module for one of its administrators, locked for a change. */
async function managed(tx: Transaction, ctx: OrgContext, module: string, change = false) {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT teamspace_id, profiles, revision FROM team_modules
      WHERE organization_id = ${ctx.orgId} AND module = ${module}
      ${change ? sql`FOR UPDATE` : sql``}`),
  );
  const snapshot = await getAccessSnapshot(ctx);
  if (!row || isClosedTeamModule(snapshot, module)) throw missing();
  if (!configures(snapshot, module)) throw new ForbiddenError(undefined, "permission_denied");
  return {
    teamspaceId: row.teamspace_id === null ? null : String(row.teamspace_id),
    revision: Number(row.revision),
    profiles: readTeamProfiles(row.profiles),
  };
}

async function membersOf(tx: Transaction, orgId: string, module: string): Promise<Row[]> {
  return rowsOf(
    await tx.execute(sql`SELECT m.user_id, m.profile, u.name, u.email
      FROM team_module_members m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${orgId} AND m.module = ${module}`),
  );
}

export function teamModuleSettings(ctx: OrgContext, module: string): Promise<TeamModuleSettings> {
  return withOrg(ctx, async (tx) => {
    const { teamspaceId, revision, profiles } = await managed(tx, ctx, module);
    const inside = await teamspacePeople(tx, ctx.orgId, teamspaceId);
    const members = (await membersOf(tx, ctx.orgId, module)).map((row) => ({
      userId: String(row.user_id),
      name: String(row.name || row.email),
      email: String(row.email),
      profile: row.profile as TeamProfile,
      inTeamspace: !inside || inside.has(String(row.user_id)),
    }));
    return {
      ...{ module, revision, profiles },
      teamspaceId: teamspaceId ?? DEFAULT_TEAMSPACE,
      members: members.sort((a, b) => compareText(a.name, b.name)),
    };
  });
}

/** Everybody of the organization, and who of them is in the teamspace of the module. */
export function teamModuleCandidates(
  ctx: OrgContext,
  module: string,
): Promise<{ id: string; name: string; email: string; inTeamspace: boolean }[]> {
  return withOrg(ctx, async (tx) => {
    const { teamspaceId } = await managed(tx, ctx, module);
    const inside = await teamspacePeople(tx, ctx.orgId, teamspaceId);
    return rowsOf(
      await tx.execute(sql`SELECT u.id, u.name, u.email FROM memberships m
        JOIN users u ON u.id = m.user_id WHERE m.organization_id = ${ctx.orgId}
          AND NOT EXISTS (SELECT 1 FROM team_module_members t
            WHERE t.organization_id = m.organization_id AND t.module = ${module}
              AND t.user_id = m.user_id)`),
    )
      .map((row) => ({
        id: String(row.id),
        name: String(row.name || row.email),
        email: String(row.email),
        inTeamspace: !inside || inside.has(String(row.id)),
      }))
      .sort((a, b) => compareText(a.name, b.name));
  });
}

/** Changes what one of the module's profiles may do. `revision` is the one the person saw. */
export function saveTeamProfile(
  ctx: OrgContext,
  module: string,
  revision: number,
  rawProfile: unknown,
  raw: unknown,
): Promise<{ revision: number; profiles: TeamProfiles }> {
  const profile = parse(profileSchema, rawProfile);
  const input: TeamProfileSettings = parse(teamProfileSettingsSchema, raw);
  return withOrg(ctx, async (tx) => {
    const now = await managed(tx, ctx, module, true);
    if (now.revision !== revision)
      throw new ConflictError(
        errorText("teamModuleChanged", "Somebody else changed this module. Open it again."),
      );
    const fields = profile === "administrator" ? {} : { ...input.fields };
    const known = new Map(
      fixtureCustomizationPort()
        .readEffectiveSync(ctx.orgId, module)
        .fields.map((field) => [field.apiName, field]),
    );
    for (const [name, access] of Object.entries(fields)) {
      const field = known.get(name);
      if (!field) delete fields[name];
      // As in the profiles of the organization: such a field could never be filled.
      else if (field.required || (access === "hidden" && MANAGED_SYSTEM_FIELDS.includes(name)))
        throw new ValidationError({
          fields: [
            errorText("teamModuleField", `The field "${field.label}" cannot be restricted.`, {
              field: field.label,
            }),
          ],
        });
    }
    const profiles: TeamProfiles = {
      ...now.profiles,
      [profile]: { actions: settledActions(profile, input.actions), fields },
    };
    await tx.execute(sql`UPDATE team_modules SET profiles = ${JSON.stringify(profiles)}::jsonb,
        revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
      WHERE organization_id = ${ctx.orgId} AND module = ${module}`);
    await bumpAccessVersion(tx, ctx.orgId);
    return { revision: now.revision + 1, profiles };
  });
}

/** Counts after a change, while the row of the module is locked. */
async function assertLimits(tx: Transaction, ctx: OrgContext, module: string): Promise<void> {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT count(*)::int AS users,
        count(*) FILTER (WHERE profile = 'administrator')::int AS administrators
      FROM team_module_members WHERE organization_id = ${ctx.orgId} AND module = ${module}`),
  );
  const { users, administrators } = TEAM_LIMITS;
  if (Number(row?.users) > users)
    throw new ValidationError({
      userIds: [
        errorText("teamModuleUsers", `A team module can have at most ${users} users.`, {
          max: users,
        }),
      ],
    });
  if (Number(row?.administrators) > administrators)
    throw new ValidationError({
      profile: [
        errorText(
          "teamModuleAdministrators",
          `A team module can have at most ${administrators} administrators.`,
          { max: administrators },
        ),
      ],
    });
  if (!Number(row?.administrators))
    throw new ValidationError({
      profile: [errorText("teamModuleLastAdministrator", "A team module needs an administrator.")],
    });
}

/** Adds people with a profile, or gives those already in the module another one. */
export function setTeamMembers(
  ctx: OrgContext,
  module: string,
  rawUsers: unknown,
  rawProfile: unknown,
): Promise<void> {
  const userIds = [...new Set(parse(usersSchema, rawUsers))];
  const profile = parse(profileSchema, rawProfile);
  return withOrg(ctx, async (tx) => {
    const { teamspaceId } = await managed(tx, ctx, module, true);
    const chosen = sql`SELECT jsonb_array_elements_text(${JSON.stringify(userIds)}::jsonb)`;
    const known = rowsOf(
      await tx.execute(sql`SELECT user_id FROM memberships
        WHERE organization_id = ${ctx.orgId} AND user_id::text IN (${chosen})`),
    );
    if (known.length !== userIds.length)
      throw new ValidationError({
        userIds: [errorText("chooseMember", "Choose a member of this organization.")],
      });
    const inside =
      profile === "requester" ? null : await teamspacePeople(tx, ctx.orgId, teamspaceId);
    if (inside && userIds.some((id) => !inside.has(id)))
      throw new ValidationError({
        userIds: [
          errorText(
            "teamModuleOutside",
            "People outside the teamspace can only be requesters of this module.",
          ),
        ],
      });
    await tx.execute(sql`INSERT INTO team_module_members
        (organization_id, module, user_id, profile, added_by)
      SELECT organization_id, ${module}, user_id, ${profile}, ${ctx.userId} FROM memberships
      WHERE organization_id = ${ctx.orgId} AND user_id::text IN (${chosen})
      ON CONFLICT (organization_id, module, user_id) DO UPDATE SET profile = excluded.profile`);
    await assertLimits(tx, ctx, module);
    await bumpAccessVersion(tx, ctx.orgId);
  });
}

/** Whoever is taken out loses the module with their next request. */
export function removeTeamMember(ctx: OrgContext, module: string, rawUser: unknown): Promise<void> {
  const userId = parse(z.uuid(), rawUser);
  return withOrg(ctx, async (tx) => {
    await managed(tx, ctx, module, true);
    const { rowCount } = await tx.execute(sql`DELETE FROM team_module_members
      WHERE organization_id = ${ctx.orgId} AND module = ${module} AND user_id = ${userId}`);
    if (!rowCount) return;
    await assertLimits(tx, ctx, module);
    await bumpAccessVersion(tx, ctx.orgId);
  });
}
