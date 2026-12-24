import { sql } from "drizzle-orm";
import { ABM_FIELDS } from "../records/abm";
import { PARTNER_CONTACT_FIELD, PARTNER_FIELD, PARTNER_LINKED_MODULES } from "../records/partners";
import { PROJECT_TASK_FIELDS } from "../records/projects";
import type { Transaction } from "../tenancy/types";
import type { ClosedApps } from "./access";
import { APPS } from "./model";

type Rows = { rows: Record<string, unknown>[] };

export async function installedAppsIn(tx: Transaction, orgId: string): Promise<Set<string>> {
  const { rows } = (await tx.execute(
    sql`SELECT app FROM installed_apps WHERE organization_id = ${orgId}`,
  )) as unknown as Rows;
  return new Set(rows.map(({ app }) => String(app)));
}

/**
 * The apps that are not installed, with the fields they have in modules of the CRM: the links to a
 * partner, the plan of a project task, and the labels of account-based marketing in the module it is set up for. Where the
 * organization had a field of its own named like a partner link before those came, the built-in
 * links do not exist (ADR 0047), so nothing is left out there.
 */
export async function loadClosedApps(tx: Transaction, orgId: string): Promise<ClosedApps> {
  const installed = await installedAppsIn(tx, orgId);
  const apps = APPS.filter((app) => !installed.has(app));
  if (!apps.length) return { apps, fields: [] };
  const named = (apiName: string) => sql`${JSON.stringify([{ apiName }])}::jsonb`;
  const { rows } = (await tx.execute(sql`
    SELECT kind, entry_key, data->'mapping'->'accounts'->>'module' AS module
    FROM record_store_entries
    WHERE organization_id = ${orgId} AND (kind = 'abm' AND entry_key = 'settings'
      OR kind = 'customization' AND entry_key = ANY (${sql.param([...PARTNER_LINKED_MODULES])}::text[])
        AND (data->'snapshot'->'fields' @> ${named(PARTNER_FIELD)}
          OR data->'snapshot'->'fields' @> ${named(PARTNER_CONTACT_FIELD)}))`)) as unknown as Rows;
  const own = new Set(rows.filter(({ kind }) => kind !== "abm").map(({ entry_key }) => entry_key));
  const scored = rows.find(({ kind }) => kind === "abm")?.module;
  return {
    apps,
    fields: [
      ...(apps.includes("prm")
        ? PARTNER_LINKED_MODULES.filter((module) => !own.has(module)).map(
            (module) => [module, [PARTNER_FIELD, PARTNER_CONTACT_FIELD]] as const,
          )
        : []),
      ...(apps.includes("projects") ? [["Tasks", PROJECT_TASK_FIELDS] as const] : []),
      ...(apps.includes("abm") && scored ? [[String(scored), ABM_FIELDS] as const] : []),
    ],
  };
}
