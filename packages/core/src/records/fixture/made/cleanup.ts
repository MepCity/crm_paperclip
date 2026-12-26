import { sql } from "drizzle-orm";
import { setModuleAccess } from "../../../access/made-modules";
import { withOrg } from "../../../tenancy";
import type { OrgContext } from "../../../tenancy/types";
import { followFormStatus } from "../../../webforms/ab-tests";

/** What outside the record state is about a module and goes with it. */
export interface ModuleSettingsUse {
  workflowRules: number;
  savedActions: number;
  /** Only those that start with the module; others lose their part of it. */
  connectedWorkflows: number;
  assignmentRules: number;
  approvalProcesses: number;
  wizards: number;
  reports: number;
  dashboardComponents: number;
}

/** Also a report on another module that reads this one, now or through a deleted link. */
const reportsOf = (orgId: string, module: string) => sql`
  organization_id = ${orgId} AND deleted_at IS NULL AND (module = ${module}
    OR jsonb_path_exists(related, '$.** ? (@.module == $module)',
      jsonb_build_object('module', ${module}::text))
    OR jsonb_path_exists(columns, '$[*].joined[*].related[*] ? (@.module == $module)',
      jsonb_build_object('module', ${module}::text)))`;

export async function settingsUse(ctx: OrgContext, module: string): Promise<ModuleSettingsUse> {
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`SELECT
      (SELECT count(*) FROM workflow_rules
        WHERE organization_id = ${ctx.orgId} AND module = ${module}) AS workflow_rules,
      (SELECT count(*) FROM automation_actions
        WHERE organization_id = ${ctx.orgId} AND module = ${module}) AS saved_actions,
      (SELECT count(*) FROM connected_workflows
        WHERE organization_id = ${ctx.orgId} AND module = ${module}) AS connected_workflows,
      (SELECT count(*) FROM assignment_rules
        WHERE organization_id = ${ctx.orgId} AND module = ${module}) AS assignment_rules,
      (SELECT count(*) FROM approval_processes
        WHERE organization_id = ${ctx.orgId} AND module = ${module} AND deleted_at IS NULL) AS approvals,
      (SELECT count(*) FROM wizards
        WHERE organization_id = ${ctx.orgId} AND module = ${module}) AS wizards,
      (SELECT count(*) FROM report_definitions WHERE ${reportsOf(ctx.orgId, module)}) AS reports,
      (SELECT count(*) FROM dashboards, jsonb_array_elements(components) AS part
        WHERE organization_id = ${ctx.orgId} AND deleted_at IS NULL
          AND part->>'module' = ${module}) AS parts`);
    const count = (name: string) => Number(rows[0]?.[name] ?? 0);
    return {
      workflowRules: count("workflow_rules"),
      savedActions: count("saved_actions"),
      connectedWorkflows: count("connected_workflows"),
      assignmentRules: count("assignment_rules"),
      approvalProcesses: count("approvals"),
      wizards: count("wizards"),
      reports: count("reports"),
      dashboardComponents: count("parts"),
    };
  });
}

/** Removes everything the tables outside the record state hold about a module. Repeatable. */
export async function removeModuleSettings(ctx: OrgContext, module: string): Promise<void> {
  const own = sql`organization_id = ${ctx.orgId} AND module = ${module}`;
  await withOrg(ctx, async (tx) => {
    // Runs go with their rule; the history of approvals stays, as after any deleted process.
    await tx.execute(sql`DELETE FROM workflow_rules WHERE ${own}`);
    await tx.execute(sql`DELETE FROM automation_actions WHERE ${own}`);
    await tx.execute(sql`DELETE FROM connected_workflows WHERE ${own}`);
    await tx.execute(sql`DELETE FROM assignment_rules WHERE ${own}`);
    await tx.execute(sql`DELETE FROM webform_auto_response_rules WHERE ${own}`);
    // Keep the forms and their history accessible from settings, as with deleted processes.
    const { rows: forms } = await tx.execute<{ id: string }>(sql`
      UPDATE webforms SET status = 'inactive', updated_at = now()
      WHERE ${own} AND status = 'active' RETURNING id`);
    for (const { id } of forms) await followFormStatus(tx, ctx.orgId, id, false);
    await tx.execute(sql`DELETE FROM custom_links WHERE ${own}`);
    await tx.execute(sql`DELETE FROM kiosk_places WHERE organization_id = ${ctx.orgId}
      AND kind = 'button' AND target IN (SELECT id::text FROM custom_buttons WHERE ${own})`);
    await tx.execute(sql`DELETE FROM custom_buttons WHERE ${own}`);
    await tx.execute(sql`UPDATE approval_requests
      SET status = 'recalled', decided_at = now(), closed_from_status = NULL
      WHERE organization_id = ${ctx.orgId} AND record_module = ${module} AND decided_at IS NULL`);
    await tx.execute(sql`UPDATE approval_processes
      SET deleted_at = now(), active = false, updated_at = now()
      WHERE ${own} AND deleted_at IS NULL`);
    await tx.execute(sql`UPDATE dashboards SET revision = revision + 1, updated_at = now(),
        components = (SELECT coalesce(jsonb_agg(part ORDER BY place), '[]'::jsonb)
          FROM jsonb_array_elements(components) WITH ORDINALITY AS list(part, place)
          WHERE part->>'module' IS DISTINCT FROM ${module})
      WHERE organization_id = ${ctx.orgId}
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(components) AS part
          WHERE part->>'module' = ${module})`);
    // Neither can one of its components come back from the trash.
    await tx.execute(sql`DELETE FROM deleted_dashboard_components
      WHERE organization_id = ${ctx.orgId} AND component->>'module' = ${module}`);
    await tx.execute(sql`UPDATE report_definitions SET deleted_at = now(), updated_at = now()
      WHERE ${reportsOf(ctx.orgId, module)}`);
    await tx.execute(sql`UPDATE work_queue_views SET revision = revision + 1, updated_at = now(),
        queues = (SELECT coalesce(jsonb_agg(queue ORDER BY place), '[]'::jsonb)
          FROM jsonb_array_elements(queues) WITH ORDINALITY AS list(queue, place)
          WHERE queue->>'module' IS DISTINCT FROM ${module})
      WHERE organization_id = ${ctx.orgId}
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(queues) AS queue
          WHERE queue->>'module' = ${module})`);
    // Drafts and defaults go with their wizard.
    await tx.execute(sql`DELETE FROM wizards WHERE ${own}`);
    await tx.execute(sql`DELETE FROM recent_items WHERE ${own}`);
    await tx.execute(sql`DELETE FROM macro_runs WHERE ${own}`);
    await tx.execute(sql`DELETE FROM macros WHERE ${own}`);
    // With everybody who was in a team module.
    await tx.execute(sql`DELETE FROM team_modules WHERE ${own}`);
  });
  // Last, so that a run that stopped before it starts again from the beginning.
  await setModuleAccess(ctx, module, null);
}
