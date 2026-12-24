import { sql } from "drizzle-orm";
import { catalogueNameOf } from "../access/catalogue";
import type { WayOut } from "../access/channel";
import { rowsOf } from "../approvals/shared";
import { ConflictError, errorText, parseInput } from "../errors";
import { moduleNamesOf } from "../records/fixture/made/store";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { recordStoreOf } from "../records/fixture/people";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  type HealthInput,
  type HealthSettings,
  healthInputSchema,
  isMarkableAsHealth,
  NO_HEALTH,
} from "./model";
import { governing, type MarkableModule, requireComplianceManager } from "./settings";

export type { HealthInput, HealthSettings } from "./model";

async function read(tx: Transaction, orgId: string, lock = sql``): Promise<HealthSettings> {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT * FROM compliance_health WHERE organization_id = ${orgId} ${lock}`),
  );
  if (!row) return NO_HEALTH;
  return {
    enabled: row.enabled === true,
    ownApps: row.own_apps === true,
    thirdParty: row.third_party === true,
    api: row.api === true,
    export: row.export === true,
    revision: Number(row.revision),
  };
}

/** In a sandbox those of production, as `complianceSettings`. */
export async function healthSettings(ctx: OrgContext): Promise<HealthSettings> {
  const home = await governing(ctx);
  return withOrg(home, (tx) => read(tx, home.orgId));
}

/** Stores the switches; answers with what an audit entry needs to know. */
export async function saveHealthSettings(
  ctx: OrgContext,
  raw: unknown,
  revision: number,
): Promise<{ settings: HealthSettings; before: HealthSettings }> {
  await requireComplianceManager(ctx);
  const input: HealthInput = parseInput(healthInputSchema, raw);
  const changed = () =>
    new ConflictError(
      errorText("complianceChanged", "Somebody else changed these settings. Reload the page."),
    );
  return withOrg(ctx, async (tx) => {
    const before = await read(tx, ctx.orgId, sql`FOR UPDATE`);
    if (before.revision !== revision) throw changed();
    const { rows } = await tx.execute(sql`
      INSERT INTO compliance_health (organization_id, enabled, own_apps, third_party, api, export,
        updated_by)
      VALUES (${ctx.orgId}, ${input.enabled}, ${input.ownApps}, ${input.thirdParty}, ${input.api},
        ${input.export}, ${ctx.userId})
      ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled,
        own_apps = excluded.own_apps, third_party = excluded.third_party, api = excluded.api,
        export = excluded.export, updated_by = excluded.updated_by, updated_at = now(),
        revision = compliance_health.revision + 1
      WHERE compliance_health.revision = ${revision}
      RETURNING revision`);
    if (!rows.length) throw changed();
    return { settings: await read(tx, ctx.orgId), before };
  });
}

/** The fields that are marked as health data, by module. */
export async function markedHealthFields(ctx: OrgContext): Promise<MarkableModule[]> {
  const { made } = await recordStoreOf(ctx);
  const port = fixtureCustomizationPort();
  const marked: MarkableModule[] = [];
  for (const module of moduleNamesOf(made)) {
    if (!port.hasModule(module)) continue;
    const effective = await port.readEffective(ctx.orgId, module);
    const fields = effective.fields.filter((field) => field.health && isMarkableAsHealth(field));
    if (fields.length) marked.push({ module, fields });
  }
  return marked;
}

/** The health fields that one of `channels` may not carry, by the name access uses. */
export async function withheldHealth(
  ctx: OrgContext,
  channels: ReadonlySet<WayOut>,
): Promise<Map<string, Set<string>>> {
  const settings = await healthSettings(ctx);
  const closed =
    settings.enabled &&
    ((settings.export && channels.has("export")) ||
      (settings.api && channels.has("api")) ||
      (settings.thirdParty && (channels.has("functions") || channels.has("external"))));
  if (!closed) return new Map();
  const home = await governing(ctx);
  // Taking a mark away in a sandbox opens nothing that is marked in production.
  const marked = [
    ...(await markedHealthFields(ctx)),
    ...(home.orgId === ctx.orgId ? [] : await markedHealthFields(home)),
  ];
  const withheld = new Map<string, Set<string>>();
  for (const { module, fields } of marked) {
    const name = catalogueNameOf(module);
    const names = withheld.get(name) ?? new Set<string>();
    withheld.set(name, names);
    for (const { apiName } of fields) names.add(apiName);
  }
  return withheld;
}
