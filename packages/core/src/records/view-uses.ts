import { sql } from "drizzle-orm";
import { ConflictError, errorText } from "../errors";
import { type OrgContext, withOrg } from "../tenancy";

/** Saved definitions that still open a view by ID. A person's list preferences can fall back. */
export async function assertViewUnused(
  ctx: OrgContext,
  module: string,
  viewId: string,
): Promise<void> {
  const component = JSON.stringify({ kind: "view", module, viewId });
  const audience = JSON.stringify({ kind: "custom_view", viewId });
  const used = await withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT EXISTS (
        SELECT 1 FROM home_pages
          WHERE organization_id = ${ctx.orgId} AND components @> jsonb_build_array(${component}::jsonb)
        UNION ALL
        SELECT 1 FROM home_page_users
          WHERE organization_id = ${ctx.orgId} AND components @> jsonb_build_array(${component}::jsonb)
        UNION ALL
        SELECT 1 FROM canvas_designs WHERE organization_id = ${ctx.orgId} AND kind = 'home'
          AND jsonb_path_exists(definition, '$.nodes.*.component ? (@.kind == "view" && @.module == $module && @.viewId == $id)',
            jsonb_build_object('module', ${module}::text, 'id', ${viewId}::text))
        UNION ALL
        SELECT 1 FROM cadences c JOIN cadence_versions v ON v.organization_id = c.organization_id
          AND v.id IN (c.draft_version_id, c.published_version_id)
          WHERE c.organization_id = ${ctx.orgId} AND c.module = ${module}
            AND v.audience @> ${audience}::jsonb
        UNION ALL
        SELECT 1 FROM mass_mails WHERE organization_id = ${ctx.orgId} AND module = ${module}
          AND view_id = ${viewId} AND status IN ('scheduled', 'sending', 'stopped')
      ) AS used`);
    return rows[0]?.used === true;
  });
  if (used)
    throw new ConflictError(
      errorText(
        "customViewUsed",
        "Remove this view from home pages, cadences or pending mass mail before deleting it.",
      ),
    );
}
