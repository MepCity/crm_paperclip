import { sql } from "drizzle-orm";
import type { AudienceSubject } from "../audience/model";
import { DEFAULT_TEAMSPACE } from "../teamspaces/model";
import type { Transaction } from "../tenancy/types";
import { readTeamProfiles, type TeamProfile } from "./team-model";
import type { AccessTeamModuleRow } from "./types";

/** The team modules of the organization with the place of one person in each. */
export async function loadTeamModules(
  tx: Transaction,
  orgId: string,
  userId: string,
): Promise<AccessTeamModuleRow[]> {
  const result = await tx.execute(sql`
    SELECT t.module, t.teamspace_id, t.profiles, m.profile, s.everyone, s.subjects
    FROM team_modules t
    LEFT JOIN team_module_members m ON m.organization_id = t.organization_id
      AND m.module = t.module AND m.user_id = ${userId}
    LEFT JOIN teamspaces s ON s.organization_id = t.organization_id AND s.id = t.teamspace_id
    WHERE t.organization_id = ${orgId}`);
  return (result as unknown as { rows: Record<string, unknown>[] }).rows.map((row) => ({
    module: String(row.module),
    profile: (row.profile as TeamProfile | null) ?? null,
    profiles: readTeamProfiles(row.profiles),
    // Without a row it is the ready-made teamspace, which everybody is in.
    teamspace: {
      id: row.teamspace_id === null ? DEFAULT_TEAMSPACE : String(row.teamspace_id),
      everyone: row.everyone !== false,
      subjects: (row.subjects as AudienceSubject[] | null) ?? [],
    },
  }));
}
