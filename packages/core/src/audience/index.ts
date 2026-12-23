import { sql } from "drizzle-orm";
import type { AccessSnapshot } from "../access/types";
import { type Row, rowsOf } from "../approvals/shared";
import { type OrgContext, withOrg } from "../tenancy";
import { compareText } from "../text";
import {
  type AudienceChoice,
  type AudienceChoices,
  type AudienceSubject,
  distinctSubjects,
} from "./model";

export * from "./model";

/** Whether the person is one of the chosen users or belongs to a chosen group, role or profile. */
export function isInAudience(
  { userId, roleId, profileId, groupIds }: AccessSnapshot,
  subjects: readonly AudienceSubject[],
): boolean {
  return subjects.some(({ kind, id }) =>
    kind === "user"
      ? id === userId
      : kind === "role"
        ? id === roleId
        : kind === "profile"
          ? id === profileId
          : (groupIds?.has(id) ?? false),
  );
}

/** Everybody who can be chosen. Callers check first that the person may choose. */
export async function audienceChoices(ctx: OrgContext): Promise<AudienceChoices> {
  const [people, groups, roles, profiles] = await withOrg(ctx, async (tx) => [
    rowsOf(
      await tx.execute(sql`SELECT u.id, u.name FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = ${ctx.orgId}`),
    ),
    rowsOf(
      await tx.execute(
        sql`SELECT id, name FROM access_groups WHERE organization_id = ${ctx.orgId}`,
      ),
    ),
    rowsOf(
      await tx.execute(sql`SELECT id, name FROM access_roles WHERE organization_id = ${ctx.orgId}`),
    ),
    rowsOf(
      await tx.execute(
        sql`SELECT id, name FROM access_profiles WHERE organization_id = ${ctx.orgId}`,
      ),
    ),
  ]);
  const choices = (rows: readonly Row[]): AudienceChoice[] =>
    rows
      .map(({ id, name }) => ({ id: String(id), name: String(name) }))
      .sort((a, b) => compareText(a.name, b.name));
  return {
    user: choices(people),
    group: choices(groups),
    role: choices(roles),
    profile: choices(profiles),
  };
}

/** Without repetitions and without what was deleted since the page was opened. */
export function knownSubjects(
  choices: AudienceChoices,
  subjects: readonly AudienceSubject[],
): AudienceSubject[] {
  return distinctSubjects(subjects).filter(({ kind, id }) =>
    choices[kind].some((choice) => choice.id === id),
  );
}
