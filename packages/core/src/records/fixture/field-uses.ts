import { sql } from "drizzle-orm";
import { closedTeamSetups } from "../../access/team-setup";
import { type NamedFieldsOptions, namedFields, namesValue } from "../../customization/named-fields";
import type { CustomizationField, EffectiveModuleDefinition } from "../../customization/types";
import { unpackReportColumns } from "../../definitions/report-categories";
import {
  type ReportRelation,
  relationKey,
  reportFieldNames,
  reportModules,
} from "../../definitions/report-relations";
import { linkSource } from "../../inventory-templates/model";
import { type KioskDefinition, kioskModules, recordSources } from "../../kiosks/model";
import { withOrg } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { lookupTargetModules } from "../contract";
import { relatedFilterRelations } from "../related-module-filters";
import { viewUsesField } from "./custom-views";
import { fixtureCustomizationPort } from "./metadata-projection";
import { loadedStore, openRecordStore } from "./open-store";

/** Everything that can name a field, in the order it is listed. */
export const FIELD_USE_KINDS = [
  "formula",
  "rollup",
  "dependency",
  "validationRule",
  "layoutRule",
  "view",
  "kanban",
  "splitView",
  "workQueue",
  "report",
  "dashboard",
  "forecast",
  "workflow",
  "assignmentRule",
  "threshold",
  "scoringRule",
  "approval",
  "review",
  "blueprint",
  "cadence",
  "journey",
  "webform",
  "autoResponse",
  "portal",
  "kiosk",
  "wizard",
  "canvas",
  "component",
  "emailTemplate",
  "inventoryTemplate",
  "territory",
  "locking",
  "segmentation",
  "cpqRule",
  /** Something in a team module that this person does not set up; it is not named. */
  "teamModule",
] as const;
export type FieldUseKind = (typeof FIELD_USE_KINDS)[number];
/** `module` is set where the name alone would not say enough; thresholds have no name at all. */
export interface FieldUse {
  kind: FieldUseKind;
  name: string;
  module?: string;
}
export interface FieldUsesOptions {
  /** Ready-made reports, which are not stored; only their charts can name a field. */
  readyReports?: () => Promise<ReadonlyMap<string, { name: string; module: string }>>;
  /** Only what uses one of these stored values of the field, rather than the field itself. */
  values?: readonly string[];
}
/** A use with the modules it tells about. */
type OwnedUse = FieldUse & { owners: readonly (string | null)[] };
type Mentions = (
  definition: unknown,
  module: string | null,
  sources?: NamedFieldsOptions["sources"],
) => boolean;
/** Whether a definition uses the field, or the values of it that were asked for. */
const mentionsOf =
  (
    module: string,
    { apiName, id }: Pick<CustomizationField, "apiName" | "id">,
    values: FieldUsesOptions["values"],
  ): Mentions =>
  (definition, owner, sources) => {
    const names = [`${module}.${apiName}`, `${module}.${id}`];
    const options = sources ? { sources } : {};
    if (values) return namesValue(definition, owner, names, values, options);
    const found = namedFields(definition, owner, options);
    return names.some((name) => found.has(name));
  };

const lookupSources = (fields: readonly CustomizationField[]) =>
  new Map(
    fields.flatMap((field) => {
      const [module] = field.dataType === "lookup" ? lookupTargetModules(field) : [];
      return module ? [[field.apiName, module] as const] : [];
    }),
  );

/** What the module definitions themselves say: formulas, rollups and rules hold ids or names. */
function definitionUses(
  modules: readonly EffectiveModuleDefinition[],
  module: string,
  target: CustomizationField,
  mentions: Mentions,
): OwnedUse[] {
  const uses: OwnedUse[] = [];
  for (const { apiName, fields, ...rules } of modules) {
    const sources = lookupSources(fields);
    const check = (kind: FieldUseKind, name: string, definition: unknown) => {
      if (mentions(definition, apiName, sources))
        uses.push({
          kind,
          name,
          owners: [apiName],
          ...(apiName === module ? {} : { module: apiName }),
        });
    };
    const label = (id: string) => fields.find((field) => field.id === id)?.label ?? id;
    for (const field of fields) {
      if (field.lifecycle !== "active" || (apiName === module && field.id === target.id)) continue;
      if (field.formula) check("formula", field.label, field.formula);
      if (field.rollup) {
        const { rollup } = field;
        // The rest of a subform's rollup names columns, not fields.
        check(
          "rollup",
          field.label,
          rollup.subform ? { module: apiName, field: rollup.field } : rollup,
        );
      }
    }
    if (apiName !== module) continue;
    for (const { parent, child } of rules.fieldDependencies)
      check("dependency", `${label(parent)} → ${label(child)}`, { parent, child });
    for (const { field, criteria } of rules.validationRules)
      check("validationRule", label(field), { field, criteria });
    for (const { name, primaryField, conditions } of rules.layoutRules)
      check("layoutRule", name, { primaryField, conditions });
  }
  return uses;
}

type Row = Record<string, unknown> & { kind: FieldUseKind; name: string; module: string | null };

/** Stored definitions outside the record state. Deleted ones and old versions no longer act. */
const storedDefinitions = (orgId: string) => {
  const mine = (table: string) => sql`${sql.identifier(table)}.organization_id = ${orgId}`;
  return sql`
    SELECT 'splitView' AS kind, name, module, jsonb_build_object('field', field, 'parts',
        jsonb_path_query_array(parts, '$[*].criteria')) AS definition
      FROM split_views WHERE ${mine("split_views")}
    UNION ALL SELECT 'workQueue', name, NULL, queues
      FROM work_queue_views WHERE ${mine("work_queue_views")}
    UNION ALL SELECT 'dashboard', name, NULL, jsonb_build_array(components, filter)
      FROM dashboards WHERE ${mine("dashboards")} AND deleted_at IS NULL
    UNION ALL SELECT 'forecast', name, 'Deals', criteria
      FROM forecasts WHERE ${mine("forecasts")} AND archived_at IS NULL AND frozen_at IS NULL
    UNION ALL SELECT 'workflow', name, module, jsonb_build_array(trigger, branches)
      FROM workflow_rules WHERE ${mine("workflow_rules")}
    UNION ALL SELECT 'assignmentRule', name, module, entries
      FROM assignment_rules WHERE ${mine("assignment_rules")}
    UNION ALL SELECT kind, name, module, jsonb_build_object('criteria', criteria, 'reviewFields',
        review_fields, 'onApprove', on_approve, 'onReject', on_reject, 'rules', rules)
      FROM approval_processes WHERE ${mine("approval_processes")} AND deleted_at IS NULL
    UNION ALL SELECT 'approval', p.name, r.record_module, r.rule_snapshot
      FROM approval_requests r JOIN approval_processes p
        ON p.organization_id = r.organization_id AND p.id = r.process_id
      WHERE r.organization_id = ${orgId} AND (r.status = 'pending' OR r.closed_from_status = 'pending')
    UNION ALL SELECT 'cadence', cadences.name, cadences.module, jsonb_build_array(steps, exit_rules)
      FROM cadences JOIN cadence_versions version
        ON version.organization_id = cadences.organization_id AND version.cadence_id = cadences.id
      WHERE ${mine("cadences")} AND version.state <> 'superseded'
    UNION ALL SELECT 'journey', journeys.name, journeys.module, jsonb_build_array(states, transitions)
      FROM journeys JOIN journey_versions version
        ON version.organization_id = journeys.organization_id AND version.journey_id = journeys.id
      WHERE ${mine("journeys")} AND version.state <> 'superseded'
    UNION ALL SELECT 'webform', webforms.name, webforms.module, version.fields
      FROM webforms JOIN webform_versions version
        ON version.organization_id = webforms.organization_id AND version.form_id = webforms.id
      WHERE ${mine("webforms")} AND (version.state IN ('draft', 'published')
        OR EXISTS (SELECT 1 FROM webform_ab_variants variant JOIN webform_ab_tests test
            ON test.organization_id = variant.organization_id AND test.id = variant.test_id
          WHERE variant.organization_id = version.organization_id
            AND variant.version_id = version.id AND test.status IN ('running', 'paused')))
    UNION ALL SELECT 'autoResponse', name, module, criteria
      FROM webform_auto_response_rules WHERE ${mine("webform_auto_response_rules")}
    UNION ALL SELECT 'portal', type.name, part.key, jsonb_build_object('fields',
        jsonb_path_query_array(part.value, '$.fields[*].apiName'))
      FROM portal_user_types type, jsonb_each(type.modules) part WHERE ${mine("type")}
    UNION ALL SELECT 'kiosk', name, module, jsonb_build_array(draft, published)
      FROM kiosks WHERE ${mine("kiosks")}
    UNION ALL SELECT 'wizard', name, module, definition
      FROM wizards WHERE ${mine("wizards")}
    UNION ALL SELECT 'canvas', name, module, definition
      FROM canvas_designs WHERE ${mine("canvas_designs")}
    UNION ALL SELECT 'canvas', t.name, v.module, jsonb_build_object('fields',
        jsonb_path_query_array(v.draft, '$.fields.*.target ? (@ != null)'), 'module', v.module)
      FROM canvas_template_views v JOIN canvas_designs t
        ON t.organization_id = v.organization_id AND t.id = v.template_id
      WHERE ${mine("v")}
    UNION ALL SELECT 'canvas', home.name, listing.module, listing.definition
      FROM canvas_designs home
      CROSS JOIN LATERAL jsonb_each(home.definition->'nodes') node
      JOIN canvas_designs listing ON listing.organization_id = home.organization_id
        AND listing.kind = 'list' AND listing.id::text = node.value->'component'->>'canvasId'
      WHERE ${mine("home")} AND home.kind = 'home' AND node.value->>'type' = 'homeComponent'
    UNION ALL SELECT 'component', name, module, jsonb_build_object('fields',
        jsonb_path_query_array(given, '$.*.field'))
      FROM (
        SELECT title AS name, target AS module, arguments AS given
          FROM ui_component_places WHERE ${mine("ui_component_places")} AND kind = 'record'
        UNION ALL SELECT name, module, component_arguments
          FROM custom_buttons WHERE ${mine("custom_buttons")}
      ) opened
    UNION ALL SELECT 'emailTemplate', name, module, jsonb_build_array(subject, body_html)
      FROM email_templates WHERE ${mine("email_templates")}
    UNION ALL SELECT 'inventoryTemplate', name, module, jsonb_build_array(definition,
        jsonb_build_object('fields', (SELECT jsonb_agg(split_part(used #>> '{}', '.', 2))
          FROM jsonb_path_query(definition, '$.**.field') used
          WHERE split_part(used #>> '{}', '.', 1) = module)))
      FROM inventory_templates WHERE ${mine("inventory_templates")}`;
};

type StoredReport = Omit<Parameters<typeof reportFieldNames>[0], "columns"> & {
  id: string;
  name: string;
  columns: Parameters<typeof unpackReportColumns>[0];
};

/** Definitions in tables of their own. */
async function tableUses(
  ctx: OrgContext,
  target: string,
  mentions: Mentions,
  { readyReports, values }: FieldUsesOptions,
): Promise<OwnedUse[]> {
  const { orgId } = ctx;
  const { definitions, reports, charts } = await withOrg(ctx, async (tx) => ({
    definitions: (await tx.execute(storedDefinitions(orgId))).rows as Row[],
    reports: (
      await tx.execute(sql`SELECT id::text, name, module, columns, criteria,
          coalesce(grouping, '[]'::jsonb) AS grouping, aggregates, sort, related
        FROM report_definitions WHERE organization_id = ${orgId} AND deleted_at IS NULL`)
    ).rows as unknown as StoredReport[],
    charts: (
      await tx.execute(
        sql`SELECT report_id, chart FROM report_charts WHERE organization_id = ${orgId}`,
      )
    ).rows as { report_id: string; chart: unknown }[],
  }));
  const uses: OwnedUse[] = [];
  for (const { kind, name, module, definition } of definitions) {
    const found =
      kind === "kiosk"
        ? (definition as (KioskDefinition | null)[]).some(
            (version) => version && mentions(version, module, kioskSources(version, module)),
          )
        : kind === "inventoryTemplate"
          ? // A letter names the fields of a linked record through the lookup, and so the lookup too.
            mentions(definition, module, linkSources(orgId, module)) ||
            (!values &&
              JSON.stringify(definition).includes(
                `${linkSource(...(target.split(".") as [string, string]))}.`,
              ))
          : mentions(definition, module);
    if (!found) continue;
    const versions = kind === "kiosk" ? (definition as (KioskDefinition | null)[]) : [];
    const owners = versions.flatMap((version) => (version ? kioskModules(version, module) : []));
    uses.push({ kind, name, owners: [module, ...owners] });
  }
  const chartOf = new Map(charts.map((row) => [row.report_id, row.chart]));
  for (const row of reports) {
    const report = { ...row, ...unpackReportColumns(row.columns) };
    if (values) {
      const filters = report.joined ?? [report];
      const usesValue = filters.some((part) => {
        const relations = (part.related ?? []) as readonly ReportRelation[];
        const sources = new Map(relations.map((item) => [relationKey(item), item.module]));
        return mentions(part.criteria, part.module, sources);
      });
      const chartSources = new Map(
        (report.related ?? []).map((item) => [relationKey(item), item.module]),
      );
      if (usesValue || mentions(chartOf.get(report.id), report.module, chartSources))
        uses.push({ kind: "report", name: report.name, owners: reportModules(report) });
      continue;
    }
    const found = new Set(
      reportFieldNames(report).map(({ module, field }) => `${module}.${field}`),
    );
    // The chart names fields the way the report does, so it is read as one more list of columns.
    const inChart = [...namedFields(chartOf.get(report.id), "-")].map((name) =>
      name.replace(/^-\./, ""),
    );
    for (const { module, field } of reportFieldNames({ ...report, columns: inChart }))
      found.add(`${module}.${field}`);
    if (found.has(target))
      uses.push({ kind: "report", name: report.name, owners: reportModules(report) });
  }
  const ready = charts.length ? await readyReports?.() : undefined;
  for (const [id, { name, module }] of ready ?? [])
    if (mentions(chartOf.get(id), module)) uses.push({ kind: "report", name, owners: [module] });
  return uses;
}

const kioskSources = (
  definition: KioskDefinition,
  module: string | null,
): NonNullable<NamedFieldsOptions["sources"]> =>
  new Map(recordSources(definition, module).map((source) => [source.ref, source.module]));

/** The modules behind the lookups of a template's module, as its fields are written. */
function linkSources(orgId: string, module: string | null): ReadonlyMap<string, string> {
  const port = fixtureCustomizationPort();
  if (!module || !port.organizationHas(orgId, module)) return new Map();
  const { fields } = port.readEffectiveSync(orgId, module);
  return new Map([...lookupSources(fields)].map(([name, to]) => [linkSource(module, name), to]));
}

/**
 * Every place that would stop working, or would silently match something else, without the field.
 * The columns of views and boards, and the layout itself, do without it and are not listed.
 */
export async function fieldUses(
  ctx: OrgContext,
  module: string,
  fieldId: string,
  options: FieldUsesOptions = {},
): Promise<readonly FieldUse[]> {
  await openRecordStore(ctx);
  const port = fixtureCustomizationPort();
  const own = await port.readEffective(ctx.orgId, module);
  const field = own.fields.find(({ id }) => id === fieldId);
  if (!field) return [];
  const target = `${module}.${field.apiName}`;
  const others = port
    .customizedModules(ctx.orgId)
    .filter((name) => name !== module && port.organizationHas(ctx.orgId, name))
    .map((name) => port.readEffectiveSync(ctx.orgId, name));
  const mentions = mentionsOf(module, field, options.values);
  const uses: OwnedUse[] = definitionUses([own, ...others], module, field, mentions);
  const store = loadedStore(ctx.orgId);
  const add = (kind: FieldUseKind, name: string, owner: string, definition: unknown) => {
    if (mentions(definition, owner)) uses.push({ kind, name, owners: [owner] });
  };
  for (const view of store?.views.values() ?? [])
    if (
      options.values
        ? (view.module === module && mentions(view.criteria, module)) ||
          view.relatedModules?.some(
            (row) =>
              relatedFilterRelations[row.module].module === module &&
              row.criteria.some((criterion) => mentions(criterion, module)),
          )
        : viewUsesField(view, module, field.apiName)
    )
      uses.push({ kind: "view", name: view.name, owners: [module] });
  for (const { name, categorizeBy, aggregateBy } of store?.kanban.get(module)?.views ?? [])
    add("kanban", name, module, { fields: [categorizeBy, aggregateBy] });
  for (const { name, module: owner, fieldRules } of store?.scoringRules.values() ?? [])
    add("scoringRule", name, owner, fieldRules);
  for (const threshold of store?.thresholds.values() ?? [])
    if (mentions(threshold, threshold.module))
      uses.push({ kind: "threshold", name: "", module, owners: [threshold.module] });
  for (const {
    name,
    module: owner,
    removed,
    field: state,
    draft,
    published,
  } of store?.blueprints.values() ?? [])
    if (!removed) add("blueprint", name, owner, { field: state, versions: [draft, published] });
  // Deleting a field asks the first two itself, in the commit.
  if (options.values) {
    for (const { name, rules } of store?.territories.values() ?? [])
      add("territory", name, module, rules[module as keyof typeof rules]);
    for (const { name, criteria } of store?.locking.get(module)?.rules ?? [])
      add("locking", name, module, criteria);
    for (const {
      name,
      module: owner,
      criteria,
      source,
      sourceCriteria,
    } of store?.segmentations.values() ?? []) {
      add("segmentation", name, owner, criteria);
      add("segmentation", name, source, sourceCriteria);
    }
    for (const rule of store?.cpqRules.values() ?? []) {
      if (!("products" in rule)) continue;
      add("cpqRule", rule.name, rule.module, rule.criteria);
      for (const { criteria } of rule.products) add("cpqRule", rule.name, "Products", criteria);
    }
  }
  uses.push(...(await tableUses(ctx, target, mentions, options)));
  const closed = await closedTeamSetups(ctx);
  const seen = new Set<string>();
  return uses
    .map(
      ({ owners, ...use }): FieldUse =>
        owners.some((owner) => owner && closed.has(owner)) ? { kind: "teamModule", name: "" } : use,
    )
    .filter(({ kind, name, module: other }) => {
      const key = JSON.stringify([kind, name, other]);
      return !seen.has(key) && seen.add(key);
    })
    .sort((a, b) => FIELD_USE_KINDS.indexOf(a.kind) - FIELD_USE_KINDS.indexOf(b.kind));
}
