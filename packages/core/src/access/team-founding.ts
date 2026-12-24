import { sql } from "drizzle-orm";
import { isUuid, type Row, rowsOf } from "../approvals/shared";
import { isInAudience } from "../audience/model";
import { errorText, ValidationError } from "../errors";
import { DEFAULT_TEAMSPACE, linkIds, type TeamspaceItem } from "../teamspaces/model";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { getAccessSnapshot } from "./context";
import { bumpAccessVersion } from "./seed";
import { startProfiles } from "./team-model";

export const lockTeamspaces = (tx: Transaction, orgId: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`teamspaces:${orgId}`}, 0))`);

/** A team module is made in a teamspace its founder is in. */
export async function assertTeamspace(ctx: OrgContext, teamspaceId: string): Promise<void> {
  if (teamspaceId === DEFAULT_TEAMSPACE) return;
  const [row] = isUuid(teamspaceId)
    ? await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT everyone, subjects FROM teamspaces
            WHERE organization_id = ${ctx.orgId} AND id = ${teamspaceId} AND NOT is_default`),
        ),
      )
    : [];
  if (!row || !(row.everyone || isInAudience(await getAccessSnapshot(ctx), row.subjects as never)))
    throw new ValidationError({
      teamspaceId: [errorText("teamModuleTeamspace", "Choose a teamspace you are in.")],
    });
}

/** The items with a new entry in the folder, or below everything without one. */
function placed(
  items: readonly TeamspaceItem[],
  module: string,
  folderId: string | null,
): TeamspaceItem[] {
  if (linkIds(items).includes(module)) return [...items];
  if (!items.some((item) => item.kind === "folder" && item.id === folderId))
    return [...items, { kind: "link", id: module }];
  return items.map((item) =>
    item.kind === "folder" && item.id === folderId
      ? { ...item, links: [...item.links, module] }
      : item,
  );
}

/** Stores who is in a new team module and where it stands. Safe to repeat. */
export async function foundTeamModule(
  ctx: OrgContext,
  module: string,
  { teamspaceId, folderId }: { teamspaceId: string; folderId: string | null },
  founderId: string,
): Promise<void> {
  await withOrg(ctx, async (tx) => {
    await lockTeamspaces(tx, ctx.orgId);
    const isDefault = teamspaceId === DEFAULT_TEAMSPACE;
    const [space] = rowsOf(
      await tx.execute(sql`SELECT id, items, known FROM teamspaces
        WHERE organization_id = ${ctx.orgId}
          AND ${isDefault ? sql`is_default` : sql`id = ${teamspaceId}`}`),
    ) as (Row & { items: TeamspaceItem[]; known: string[] })[];
    // The teamspace may have been deleted since; the ready-made one is always there.
    const home = isDefault || !space ? null : String(space.id);
    const { rowCount } = await tx.execute(sql`INSERT INTO team_modules
        (organization_id, module, teamspace_id, profiles, created_by, updated_by)
      VALUES (${ctx.orgId}, ${module}, ${home}, ${JSON.stringify(startProfiles())}::jsonb,
        ${founderId}, ${founderId})
      ON CONFLICT DO NOTHING`);
    if (rowCount) {
      await tx.execute(sql`INSERT INTO team_module_members
          (organization_id, module, user_id, profile, added_by)
        SELECT ${ctx.orgId}, ${module}, user_id, 'administrator', user_id FROM memberships
        WHERE organization_id = ${ctx.orgId} AND user_id = ${founderId}`);
      if (space)
        await tx.execute(sql`UPDATE teamspaces SET revision = revision + 1, updated_at = now(),
            items = ${JSON.stringify(placed(space.items, module, folderId))}::jsonb,
            known = ${JSON.stringify(isDefault ? [...new Set([...space.known, module])] : [])}::jsonb
          WHERE organization_id = ${ctx.orgId} AND id = ${space.id}`);
    }
    await bumpAccessVersion(tx, ctx.orgId);
  });
}
