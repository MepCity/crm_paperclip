import { sql } from "drizzle-orm";
import { type Row, rowsOf } from "../approvals/shared";
import type { AudienceSubject } from "../audience/model";
import { expandPeople } from "../automation/people";
import type { Transaction } from "../tenancy/types";

/** Everybody a teamspace is for; null for one that is for the whole organization. */
export async function teamspacePeople(
  tx: Transaction,
  orgId: string,
  teamspaceId: string | null,
): Promise<ReadonlySet<string> | null> {
  if (teamspaceId === null) return null;
  const [row] = rowsOf(
    await tx.execute(sql`SELECT everyone, subjects FROM teamspaces
      WHERE organization_id = ${orgId} AND id = ${teamspaceId}`),
  );
  if (!row || row.everyone === true) return null;
  const subjects = row.subjects as readonly AudienceSubject[];
  const people = new Set(
    await expandPeople(
      tx,
      orgId,
      subjects.flatMap(({ kind, id }) => (kind === "profile" ? [] : [{ kind, id }])),
    ),
  );
  const profiles = subjects.filter(({ kind }) => kind === "profile").map(({ id }) => id);
  if (profiles.length)
    for (const { user_id } of rowsOf(
      await tx.execute(sql`SELECT user_id FROM member_access WHERE organization_id = ${orgId}
        AND profile_id::text IN
          (SELECT jsonb_array_elements_text(${JSON.stringify(profiles)}::jsonb))`),
    ))
      people.add(String(user_id));
  return people;
}

/**
 * The people who open a team module, for what is sent about its records without a person asking:
 * a notification of a rule, an approval. Null for a module of the whole organization.
 */
export async function teamModuleReaders(
  tx: Transaction,
  orgId: string,
  module: string,
): Promise<ReadonlySet<string> | null> {
  const [team] = rowsOf(
    await tx.execute(sql`SELECT teamspace_id FROM team_modules
      WHERE organization_id = ${orgId} AND module = ${module}`),
  );
  if (!team) return null;
  const ids = (rows: readonly Row[]) => rows.map(({ user_id }) => String(user_id));
  const inside = await teamspacePeople(
    tx,
    orgId,
    team.teamspace_id === null ? null : String(team.teamspace_id),
  );
  const members = ids(
    rowsOf(
      await tx.execute(sql`SELECT user_id FROM team_module_members WHERE organization_id = ${orgId}
        AND module = ${module} AND profile <> 'requester'`),
    ),
  ).filter((id) => !inside || inside.has(id));
  const administrators = ids(
    rowsOf(
      await tx.execute(sql`SELECT a.user_id FROM member_access a
        JOIN access_profiles p ON p.organization_id = a.organization_id AND p.id = a.profile_id
        WHERE a.organization_id = ${orgId} AND p.kind = 'administrator'`),
    ),
  );
  return new Set([...members, ...administrators]);
}

/** Those of `people` who may hear about records of the module. */
export async function mayHearOf(
  tx: Transaction,
  orgId: string,
  module: string,
  people: readonly string[],
): Promise<string[]> {
  const readers = people.length ? await teamModuleReaders(tx, orgId, module) : null;
  return readers ? people.filter((id) => readers.has(id)) : [...people];
}
