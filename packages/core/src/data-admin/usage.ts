import { type SQL, sql } from "drizzle-orm";
import { type OrgContext, withOrg } from "../tenancy";
import type { AdminTool } from "./unused";

/**
 * Who made an item, and when anybody last used it. The services that list the items say only what
 * their own pages show. The callers have checked the rights.
 */
export interface ItemUsage {
  createdBy: string | null;
  createdAt: string | null;
  modifiedBy: string | null;
  modifiedAt: string | null;
  lastUsedAt: string | null;
  /** Something that stays refers to the item. */
  referenced: boolean;
  /** Submissions of a web form nobody has decided yet. */
  waiting: boolean;
}

const queries: Readonly<Record<AdminTool, (orgId: string) => SQL>> = {
  templates: (org) => sql`
    SELECT id::text, created_by, created_at, modified_by, modified_at, last_used_at
    FROM email_templates WHERE organization_id = ${org}`,
  // Every user has an own row; the view itself lies in the record store.
  views: (org) => sql`
    SELECT view_id AS id, max(last_used_at) AS last_used_at FROM custom_view_user_state
    WHERE organization_id = ${org} GROUP BY view_id`,
  workflows: (org) => sql`
    SELECT w.id::text, w.created_by, w.created_at, w.updated_by AS modified_by,
      w.updated_at AS modified_at,
      (SELECT max(coalesce(r.finished_at, r.created_at)) FROM automation_runs r
        WHERE r.organization_id = w.organization_id AND r.rule_id = w.id) AS last_used_at
    FROM workflow_rules w WHERE w.organization_id = ${org}`,
  reports: (org) => sql`
    SELECT r.id::text, r.created_by, r.created_at, r.updated_by AS modified_by,
      r.updated_at AS modified_at,
      (SELECT max(s.viewed_at) FROM report_user_state s
        WHERE s.organization_id = r.organization_id AND s.report_id = r.id::text) AS last_used_at
    FROM report_definitions r WHERE r.organization_id = ${org} AND r.deleted_at IS NULL`,
  roles: (org) => sql`
    SELECT r.id::text, r.created_by, r.created_at, r.modified_by, r.updated_at AS modified_at,
      (EXISTS (SELECT 1 FROM access_roles c
          WHERE c.organization_id = r.organization_id AND c.parent_role_id = r.id)
        OR EXISTS (SELECT 1 FROM invitations i
          WHERE i.organization_id = r.organization_id AND i.role_id = r.id
            AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now())
        OR EXISTS (SELECT 1 FROM access_group_members g
          WHERE g.organization_id = r.organization_id AND g.member_id = r.id
            AND g.member_kind IN ('role', 'role_and_subordinates'))
        OR EXISTS (SELECT 1 FROM access_sharing_rules s
          WHERE s.organization_id = r.organization_id
            AND ((s.source_id = r.id AND s.source_kind <> 'group')
              OR (s.target_id = r.id AND s.target_kind <> 'group')))
        OR EXISTS (SELECT 1 FROM security_policies s
          WHERE s.organization_id = r.organization_id
            AND s.assignees @> jsonb_build_array(jsonb_build_object('id', r.id)))
        OR EXISTS (SELECT 1 FROM email_template_shares t
          WHERE t.organization_id = r.organization_id AND t.role_id = r.id)
        OR EXISTS (SELECT 1 FROM inventory_template_shares t
          WHERE t.organization_id = r.organization_id AND t.role_id = r.id)
        OR EXISTS (SELECT 1 FROM macro_shares t
          WHERE t.organization_id = r.organization_id AND t.role_id = r.id)) AS referenced
    FROM access_roles r WHERE r.organization_id = ${org}`,
  // The service refuses a profile that any invitation names, an old one too.
  profiles: (org) => sql`
    SELECT p.id::text, p.created_by, p.created_at, p.modified_by, p.updated_at AS modified_at,
      EXISTS (SELECT 1 FROM invitations i
        WHERE i.organization_id = p.organization_id AND i.profile_id = p.id) AS referenced
    FROM access_profiles p WHERE p.organization_id = ${org}`,
  webforms: (org) => sql`
    SELECT f.id::text, f.created_by, f.created_at, f.updated_by AS modified_by,
      f.updated_at AS modified_at,
      (SELECT max(s.created_at) FROM webform_submissions s
        WHERE s.organization_id = f.organization_id AND s.form_id = f.id) AS last_used_at,
      EXISTS (SELECT 1 FROM webform_submissions s
        WHERE s.organization_id = f.organization_id AND s.form_id = f.id
          AND s.decision IS NULL AND s.payload IS NOT NULL) AS waiting
    FROM webforms f WHERE f.organization_id = ${org}`,
};

export async function itemUsage(
  ctx: OrgContext,
  tool: AdminTool,
): Promise<ReadonlyMap<string, ItemUsage>> {
  const { rows } = await withOrg(ctx, (tx) => tx.execute(queries[tool](ctx.orgId)));
  const text = (value: unknown) => (value == null ? null : String(value));
  const time = (value: unknown) =>
    value == null ? null : new Date(value as string | Date).toISOString();
  return new Map(
    rows.map((row) => [
      String(row.id),
      {
        createdBy: text(row.created_by),
        createdAt: time(row.created_at),
        modifiedBy: text(row.modified_by),
        modifiedAt: time(row.modified_at),
        lastUsedAt: time(row.last_used_at),
        referenced: row.referenced === true,
        waiting: row.waiting === true,
      },
    ]),
  );
}
