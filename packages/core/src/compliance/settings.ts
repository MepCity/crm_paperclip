import { sql } from "drizzle-orm";
import { catalogueNameOf } from "../access/catalogue";
import { getAccessSnapshot } from "../access/context";
import { closedModules } from "../access/team-setup";
import type { AccessSnapshot } from "../access/types";
import { adminPermitted } from "../access-gate";
import { rowsOf } from "../approvals/shared";
import { ConflictError, errorText, ForbiddenError, parseInput, ValidationError } from "../errors";
import type { FieldDefinition } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { bundleOf } from "../records/fixture/made/store";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { type PeopleModule, recordStoreOf } from "../records/fixture/people";
import { isMadeModule } from "../records/made-modules";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  type Channel,
  COMPLIANCE_LIMITS,
  type ComplianceInput,
  type ComplianceSettings,
  complianceInputSchema,
  DEFAULT_MODULES,
  isMarkable,
  NO_COMPLIANCE,
  withheldFields,
} from "./model";

export const isComplianceManager = (ctx: OrgContext): Promise<boolean> =>
  adminPermitted(ctx, "manageCompliance", getAccessSnapshot);

export async function requireComplianceManager(ctx: OrgContext): Promise<void> {
  if (!(await isComplianceManager(ctx))) throw new ForbiddenError(undefined, "permission_denied");
}

/** The settings as stored; an organization that never opened the page has the area switched off. */
export async function readSettings(
  tx: Transaction,
  orgId: string,
  lock = sql``,
): Promise<ComplianceSettings> {
  const [row] = rowsOf(
    await tx.execute(
      sql`SELECT * FROM compliance_settings WHERE organization_id = ${orgId} ${lock}`,
    ),
  );
  if (!row) return NO_COMPLIANCE;
  const { enabled, modules, fields, limits, consent, forms, revision } = row;
  return {
    enabled: enabled === true,
    modules: modules as string[],
    fields: fields as ComplianceSettings["fields"],
    limits: { ...NO_COMPLIANCE.limits, ...(limits as object) },
    consent: { ...NO_COMPLIANCE.consent, ...(consent as object) },
    forms: { ...NO_COMPLIANCE.forms, ...(forms as object) },
    revision: Number(revision),
  };
}

export const complianceSettings = (ctx: OrgContext): Promise<ComplianceSettings> =>
  withOrg(ctx, (tx) => readSettings(tx, ctx.orgId));

const system = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, schema: fixtureSchemaCoordinator() });

/** The modules of `names` that still exist, as the search for a person needs them. */
export async function peopleModules(
  ctx: OrgContext,
  names: readonly string[],
): Promise<PeopleModule[]> {
  const records = system(ctx);
  const store = await recordStoreOf(ctx);
  const found: PeopleModule[] = [];
  for (const module of names) {
    if (!store.modules.has(module)) continue;
    const { fields } = await records.getModule(module);
    found.push({ module, nameField: bundleOf(module)?.displayNameField ?? "id", fields });
  }
  return found;
}

export interface MarkableModule {
  module: string;
  fields: FieldDefinition[];
}

/** Modules that can hold people, with the fields that can be marked, as far as the person opens them. */
export async function markableModules(ctx: OrgContext): Promise<MarkableModule[]> {
  const closed = await closedModules(ctx);
  return (await everyMarkable(ctx)).filter(({ module }) => !closed.has(module));
}

async function everyMarkable(ctx: OrgContext): Promise<MarkableModule[]> {
  const store = await recordStoreOf(ctx);
  const names = [
    ...DEFAULT_MODULES,
    ...[...store.made].flatMap(([name, entry]) => (entry.deletedTime ? [] : [name])),
  ];
  return (await peopleModules(ctx, names)).map(({ module, fields }) => ({
    module,
    fields: (fields as readonly FieldDefinition[]).filter(isMarkable),
  }));
}

/** Stores the whole page; answers with what an audit entry needs to know. */
export async function saveComplianceSettings(
  ctx: OrgContext,
  raw: unknown,
  revision: number,
): Promise<{ settings: ComplianceSettings; before: ComplianceSettings }> {
  await requireComplianceManager(ctx);
  const input: ComplianceInput = parseInput(complianceInputSchema, raw);
  const known = new Map(
    (await everyMarkable(ctx)).map(({ module, fields }) => [
      module,
      new Set(fields.map((field) => field.apiName)),
    ]),
  );
  const problems: Record<string, string[]> = {};
  if (input.modules.some((module) => !known.has(module))) problems.modules = ["module"];
  if (input.enabled && !input.modules.length) problems.modules = ["required"];
  const fields: ComplianceInput["fields"] = {};
  for (const [module, marks] of Object.entries(input.fields)) {
    const names = known.get(module);
    // A module or field that is gone since takes its marks along.
    if (!names) continue;
    const kept = Object.entries(marks).filter(([field]) => names.has(field));
    if (kept.length > COMPLIANCE_LIMITS.fieldsPerModule) problems[`fields.${module}`] = ["limit"];
    if (kept.length) fields[module] = Object.fromEntries(kept);
  }
  for (const language of ["tr", "en"] as const)
    for (const part of ["purpose", "statement"] as const)
      if (!input.forms[language][part]) problems[`forms.${language}.${part}`] = ["required"];
  if (Object.keys(problems).length) throw new ValidationError(problems);
  const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
  return withOrg(ctx, async (tx) => {
    const before = await readSettings(tx, ctx.orgId, sql`FOR UPDATE`);
    if (before.revision !== revision)
      throw new ConflictError(
        errorText("complianceChanged", "Somebody else changed these settings. Reload the page."),
      );
    const { rows } = await tx.execute(sql`
      INSERT INTO compliance_settings (organization_id, enabled, modules, fields, limits, consent,
        forms, updated_by)
      VALUES (${ctx.orgId}, ${input.enabled}, ${json([...new Set(input.modules)])},
        ${json(fields)}, ${json(input.limits)}, ${json(input.consent)}, ${json(input.forms)},
        ${ctx.userId})
      ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled,
        modules = excluded.modules, fields = excluded.fields, limits = excluded.limits,
        consent = excluded.consent, forms = excluded.forms, updated_by = excluded.updated_by,
        updated_at = now(), revision = compliance_settings.revision + 1
      WHERE compliance_settings.revision = ${revision}
      RETURNING revision`);
    if (!rows.length)
      throw new ConflictError(
        errorText("complianceChanged", "Somebody else changed these settings. Reload the page."),
      );
    return { settings: await readSettings(tx, ctx.orgId), before };
  });
}

/**
 * The rights of a person with the personal fields taken out that `channels` may not carry. It
 * counts for administrators too: the limit is about the way out, not about the person.
 */
export async function limitedAccess(
  ctx: OrgContext,
  snapshot: AccessSnapshot,
  ...channels: readonly Channel[]
): Promise<AccessSnapshot> {
  const settings = await complianceSettings(ctx);
  const withheld = new Map(
    settings.modules.flatMap((module) => {
      const fields = channels.flatMap((channel) => withheldFields(settings, module, channel));
      return fields.length ? [[catalogueNameOf(module), new Set(fields)] as const] : [];
    }),
  );
  return withheld.size ? { ...snapshot, withheld } : snapshot;
}

/** Whether the module is one where the area can look after people. */
export const holdsPeople = (module: string): boolean =>
  (DEFAULT_MODULES as readonly string[]).includes(module) || isMadeModule(module);
