import type { OrgTransaction } from "@crm/db/tenancy";
import { type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { closedTeamSetups } from "../../access/team-setup";
import { type FieldRename, nameAfter, renamedTemplate } from "../../customization/field-rename";
import { type NamedFieldsOptions, namedFields, namesValue } from "../../customization/named-fields";
import { refusal, usedRefusal } from "../../customization/refusals";
import type { CustomizationField, EffectiveModuleDefinition } from "../../customization/types";
import { unpackReportColumns } from "../../definitions/report-categories";
import {
  type ReportRelation,
  relationKey,
  reportFieldNames,
  reportModules,
} from "../../definitions/report-relations";
import { fieldsOf, linkSource, type TemplateDefinition } from "../../inventory-templates/model";
import { type KioskDefinition, kioskModules, recordSources } from "../../kiosks/model";
import { DATE_ONLY_SUFFIX } from "../../mail/merge";
import type { SplitPart } from "../../split-views/types";
import { withOrg } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { keyParts, nameKey } from "../../translations/model";
import { lookupTargetModules } from "../contract";
import { criteriaRows } from "../criteria-pattern";
import { relatedFilterRelations } from "../related-module-filters";
import { renameCriteria } from "../validation-rules";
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
  /** Renaming needs column bindings and structured definitions that retirement can ignore. */
}
/** A use with the modules it tells about. */
type RenameOnlyKind =
  | "macro"
  | "clientScript"
  | "motivator"
  | "registrationMapping"
  | "homePage"
  | "configurationTransfer"
  | "pendingWork"
  | "pendingImport"
  | "pendingExport";
type OwnedUse = Omit<FieldUse, "kind"> & {
  kind: FieldUseKind | RenameOnlyKind;
  owners: readonly (string | null)[];
};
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

type Row = Record<string, unknown> & {
  kind: OwnedUse["kind"];
  name: string;
  module: string | null;
};

/** Stored definitions outside the record state. Deleted ones and old versions no longer act. */
const storedDefinitions = (orgId: string, rename = false) => {
  const mine = (table: string) => sql`${sql.identifier(table)}.organization_id = ${orgId}`;
  return sql`
    SELECT 'splitView' AS kind, name, module, jsonb_build_object('field', field, 'parts',
        jsonb_path_query_array(parts, '$[*].criteria')) AS definition
      FROM split_views WHERE ${mine("split_views")}
    UNION ALL SELECT 'workQueue', name, NULL, queues
      FROM work_queue_views WHERE ${mine("work_queue_views")}
    UNION ALL SELECT 'dashboard', name, NULL, jsonb_build_array(components, filter)
      FROM dashboards WHERE ${mine("dashboards")} ${rename ? sql.empty() : sql`AND deleted_at IS NULL`}
    UNION ALL SELECT 'forecast', name, 'Deals', criteria
      FROM forecasts WHERE ${mine("forecasts")} AND archived_at IS NULL AND frozen_at IS NULL
    UNION ALL SELECT 'workflow', name, module, jsonb_build_array(trigger, branches)
      FROM workflow_rules WHERE ${mine("workflow_rules")}
    UNION ALL SELECT 'assignmentRule', name, module, entries
      FROM assignment_rules WHERE ${mine("assignment_rules")}
    UNION ALL SELECT kind, name, module, jsonb_build_object('criteria', criteria, 'reviewFields',
        review_fields, 'onApprove', on_approve, 'onReject', on_reject, 'rules', rules)
      FROM approval_processes WHERE ${mine("approval_processes")} ${rename ? sql.empty() : sql`AND deleted_at IS NULL`}
    UNION ALL SELECT 'approval', p.name, r.record_module, r.rule_snapshot
      FROM approval_requests r JOIN approval_processes p
        ON p.organization_id = r.organization_id AND p.id = r.process_id
      WHERE r.organization_id = ${orgId} AND (r.status = 'pending' OR r.closed_from_status = 'pending')
    UNION ALL SELECT 'cadence', cadences.name, cadences.module, jsonb_build_array(steps, exit_rules)
      FROM cadences JOIN cadence_versions version
        ON version.organization_id = cadences.organization_id AND version.cadence_id = cadences.id
      WHERE ${mine("cadences")} AND (version.state <> 'superseded' ${
        rename
          ? sql`
        OR EXISTS (SELECT 1 FROM cadence_enrollments enrolment
          WHERE enrolment.organization_id = version.organization_id AND enrolment.version_id = version.id
            AND enrolment.state IN ('active', 'paused'))`
          : sql.empty()
      })
    UNION ALL SELECT 'journey', journeys.name, journeys.module, jsonb_build_array(states, transitions)
      FROM journeys JOIN journey_versions version
        ON version.organization_id = journeys.organization_id AND version.journey_id = journeys.id
      WHERE ${mine("journeys")} AND (version.state <> 'superseded' ${
        rename
          ? sql`
        OR EXISTS (SELECT 1 FROM journey_instances instance
          WHERE instance.organization_id = version.organization_id AND instance.version_id = version.id
            AND instance.status = 'active')`
          : sql.empty()
      })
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
    ${
      rename
        ? sql`
    UNION ALL SELECT 'homePage', name, NULL, components
      FROM home_pages WHERE ${mine("home_pages")}
    UNION ALL SELECT 'homePage', '', NULL, jsonb_build_array(components, lists, activities)
      FROM home_page_users WHERE ${mine("home_page_users")}
    UNION ALL SELECT 'configurationTransfer', '', NULL, package
      FROM configuration_transfers WHERE ${mine("configuration_transfers")}
        AND status = 'offered' AND expires_at > now()
    UNION ALL SELECT 'dashboard', d.name, NULL, c.component
      FROM deleted_dashboard_components c JOIN dashboards d
        ON d.organization_id = c.organization_id AND d.id = c.dashboard_id
      WHERE ${mine("c")}
    UNION ALL SELECT 'wizard', w.name, w.module, draft.form_values
      FROM wizard_drafts draft JOIN wizards w
        ON w.organization_id = draft.organization_id AND w.id = draft.wizard_id
      WHERE ${mine("draft")}
    UNION ALL SELECT 'webform', test.name, form.module, variant.fields
      FROM webform_ab_variants variant JOIN webform_ab_tests test
        ON test.organization_id = variant.organization_id AND test.id = variant.test_id
      JOIN webforms form ON form.organization_id = test.organization_id AND form.id = test.form_id
      WHERE ${mine("variant")} AND test.status <> 'launched'
    UNION ALL SELECT 'webform', form.name, form.module, version.fields
      FROM webform_submissions submission JOIN webforms form
        ON form.organization_id = submission.organization_id AND form.id = submission.form_id
      JOIN webform_versions version
        ON version.organization_id = submission.organization_id AND version.id = submission.version_id
      WHERE ${mine("submission")} AND submission.decision IS NULL AND submission.payload IS NOT NULL
    UNION ALL SELECT 'workflow', name, module, jsonb_build_array(draft, published)
      FROM connected_workflows WHERE ${mine("connected_workflows")}
    UNION ALL SELECT 'workflow', name, module, config
      FROM automation_actions WHERE ${mine("automation_actions")}
    UNION ALL SELECT 'workflow', rule_name, module, jsonb_build_array(actions, snapshot)
      FROM automation_runs WHERE ${mine("automation_runs")} AND status IN ('scheduled', 'pending')
    UNION ALL SELECT 'macro', name, module, actions
      FROM macros WHERE ${mine("macros")}
    UNION ALL SELECT 'macro', macro_name, module, actions
      FROM macro_runs WHERE ${mine("macro_runs")} AND status IN ('queued', 'running')
    UNION ALL SELECT 'clientScript', name, module, jsonb_build_object('field', field)
      FROM client_scripts WHERE ${mine("client_scripts")}
    UNION ALL SELECT 'motivator', name, module, jsonb_build_array(criteria, points,
        jsonb_build_object('fields', jsonb_build_array(time_field, recipient)))
      FROM motivator_kpis WHERE ${mine("motivator_kpis")}
    UNION ALL SELECT 'registrationMapping', '', NULL, registration->'mapping'
      FROM partner_settings WHERE ${mine("partner_settings")}
    UNION ALL SELECT 'pendingWork', kind, payload->>'module', payload
      FROM jobs WHERE ${mine("jobs")} AND status IN ('queued', 'running')
    UNION ALL SELECT 'pendingImport', file_name, module, NULL
      FROM transfer_imports WHERE ${mine("transfer_imports")} AND status = 'running'
    UNION ALL SELECT 'pendingExport', file_name, module, jsonb_build_object('columns', columns, 'request', request)
      FROM transfer_exports WHERE ${mine("transfer_exports")} AND status = 'running'
    `
        : sql`
    UNION ALL SELECT 'emailTemplate', name, module, jsonb_build_array(subject, body_html)
      FROM email_templates WHERE ${mine("email_templates")}
    UNION ALL SELECT 'inventoryTemplate', name, module, jsonb_build_array(definition,
        jsonb_build_object('fields', (SELECT jsonb_agg(split_part(used #>> '{}', '.', 2))
          FROM jsonb_path_query(definition, '$.**.field') used
          WHERE split_part(used #>> '{}', '.', 1) = module)))
      FROM inventory_templates WHERE ${mine("inventory_templates")}`
    }`;
};

type StoredReport = Omit<Parameters<typeof reportFieldNames>[0], "columns"> & {
  id: string;
  name: string;
  columns: Parameters<typeof unpackReportColumns>[0];
};

/** Definitions in tables of their own. */
async function tableUses(
  read: (statement: SQL) => Promise<Record<string, unknown>[]>,
  orgId: string,
  target: { module: string; names: ReadonlySet<string> },
  mentions: Mentions,
  { readyReports, values }: FieldUsesOptions,
  rename = false,
): Promise<OwnedUse[]> {
  const definitions = (await read(storedDefinitions(orgId, rename))) as Row[];
  const reports = (await read(sql`SELECT id::text, name, module, columns, criteria,
      coalesce(grouping, '[]'::jsonb) AS grouping, aggregates, sort, related
    FROM report_definitions WHERE organization_id = ${orgId}
      ${rename ? sql.empty() : sql`AND deleted_at IS NULL`}`)) as unknown as StoredReport[];
  const charts = (await read(
    sql`SELECT report_id, chart FROM report_charts WHERE organization_id = ${orgId}`,
  )) as { report_id: string; chart: unknown }[];
  const uses: OwnedUse[] = [];
  for (const { kind, name, module, definition } of definitions) {
    if (rename && kind === "splitView") continue;
    const found =
      rename && kind === "pendingImport"
        ? module === target.module
        : kind === "kiosk"
          ? (definition as (KioskDefinition | null)[]).some(
              (version) => version && mentions(version, module, kioskSources(version, module)),
            )
          : kind === "inventoryTemplate"
            ? mentionsInventoryTemplate(
                definition,
                module,
                linkSources(orgId, module),
                mentions,
                values,
                target,
              )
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
    // The chart names fields the way the report does, so it is read as one more list of columns.
    const inChart = [...namedFields(chartOf.get(report.id), "-")].map((name) =>
      name.replace(/^-\./, ""),
    );
    const references = [
      ...reportFieldNames(report),
      ...reportFieldNames({ ...report, columns: inChart }),
    ];
    if (
      references.some(({ module, field }) => module === target.module && target.names.has(field)) ||
      (rename && mentions(chartOf.get(report.id), report.module))
    )
      uses.push({ kind: "report", name: report.name, owners: reportModules(report) });
  }
  if (rename) {
    const saved = new Set(reports.map(({ id }) => id));
    for (const { report_id, chart } of charts)
      if (!saved.has(report_id) && mentions(chart, null))
        uses.push({ kind: "report", name: report_id, owners: [null] });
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

function mentionsInventoryTemplate(
  definition: unknown,
  module: string | null,
  sources: ReadonlyMap<string, string>,
  mentions: Mentions,
  values: FieldUsesOptions["values"],
  target: { module: string; names: ReadonlySet<string> },
): boolean {
  if (mentions(definition, module, sources)) return true;
  if (values) return false;
  // A template names the lookup through which it reads a linked record as well.
  if (
    [...target.names].some((field) =>
      JSON.stringify(definition).includes(`${linkSource(target.module, field)}.`),
    )
  )
    return true;
  const [template] = definition as [TemplateDefinition];
  return Boolean(
    template?.kind &&
      mentions(
        {
          fields: [...fieldsOf(template)].flatMap((path) =>
            path.endsWith(DATE_ONLY_SUFFIX) ? [path.slice(0, -DATE_ONLY_SUFFIX.length)] : [],
          ),
        },
        module,
        sources,
      ),
  );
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
  const target = { module, names: new Set([field.apiName]) };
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
  uses.push(
    ...(await withOrg(ctx, (tx) =>
      tableUses(
        async (statement) => (await tx.execute(statement)).rows,
        ctx.orgId,
        target,
        mentions,
        options,
      ),
    )),
  );
  const closed = await closedTeamSetups(ctx);
  const seen = new Set<string>();
  return uses
    .map(
      ({ owners, ...use }): FieldUse =>
        owners.some((owner) => owner && closed.has(owner))
          ? { kind: "teamModule", name: "" }
          : { ...use, kind: use.kind as FieldUseKind },
    )
    .filter(({ kind, name, module: other }) => {
      const key = JSON.stringify([kind, name, other]);
      return !seen.has(key) && seen.add(key);
    })
    .sort((a, b) => FIELD_USE_KINDS.indexOf(a.kind) - FIELD_USE_KINDS.indexOf(b.kind));
}

/** A conservative check of structured bindings in definitions we do not publish with records. */
function renameMentions(rename: FieldRename): Mentions {
  const { module, fieldIds, names } = rename;
  const links = new Set([...names.keys()].map((name) => linkSource(module, name)));
  const refersToField = (field: string) => names.has(field) || fieldIds.has(field);
  const matches = (value: string, own: string | null, sources?: NamedFieldsOptions["sources"]) => {
    const dot = value.lastIndexOf(".");
    if (dot < 0) return (own === module || own === null) && refersToField(value);
    const prefix = value.slice(0, dot);
    if (links.has(prefix)) return true;
    const target = sources?.get(prefix) ?? prefix;
    const field = value.slice(dot + 1);
    return (
      refersToField(field) &&
      (target === module ||
        (!sources?.has(prefix) && (prefix.includes(">") || prefix.includes("<"))))
    );
  };
  const descriptive = new Set([
    "name",
    "label",
    "title",
    "description",
    "subject",
    "text",
    "body",
    "bodyHtml",
    "message",
    "value",
    "defaultValue",
    "code",
    "sourceCode",
    "script",
  ]);
  const walk = (
    node: unknown,
    own: string | null,
    sources?: NamedFieldsOptions["sources"],
  ): boolean => {
    if (typeof node === "string") return matches(node, own, sources);
    if (Array.isArray(node)) return node.some((item) => walk(item, own, sources));
    if (node === null || typeof node !== "object") return false;
    const entries = Object.entries(node);
    const data = node as Record<string, unknown>;
    const bound = [data.target, data.of].find(
      (ref) => typeof ref === "string" && sources?.has(ref),
    );
    const inside =
      typeof bound === "string"
        ? (sources?.get(bound) ?? own)
        : typeof data.module === "string"
          ? data.module
          : own;
    return entries.some(
      ([key, value]) =>
        matches(key, inside, sources) || (!descriptive.has(key) && walk(value, inside, sources)),
    );
  };
  return walk;
}

/** Checks dependencies that cannot safely move with this publication, on the record commit's connection. */
export async function renameStoredBindings(
  tx: OrgTransaction,
  orgId: string,
  rename: FieldRename,
): Promise<void> {
  const dialect = new PgDialect();
  const read = async (statement: SQL) => {
    const { sql: query, params } = dialect.sqlToQuery(statement);
    return (await tx.query(query, params)).rows;
  };
  const { module, names, fieldIds, hiddenModules } = rename;
  const uses = await tableUses(
    read,
    orgId,
    { module, names: new Set([...names.keys(), ...fieldIds]) },
    renameMentions(rename),
    {},
    true,
  );

  // Existing readers can hold snapshots keyed by the old name. Moving these policies underneath
  // such a reader would expose values when it next sees the updated record state.
  const { rows: policies } = await tx.query<{ policy: string }>(
    `
    SELECT 'permissions' AS policy FROM access_field_permissions
      WHERE organization_id = $1 AND module = $2 AND field_api_name = ANY($3::text[])
    UNION SELECT 'masking' FROM field_masking
      WHERE organization_id = $1 AND ((fields -> $2::text) ?| $3::text[])
    UNION SELECT 'compliance' FROM compliance_settings
      WHERE organization_id = $1 AND ((fields -> $2::text) ?| $3::text[])
    UNION SELECT 'team' FROM team_modules
      WHERE organization_id = $1 AND module = $2
        AND EXISTS (SELECT 1 FROM jsonb_each(profiles) AS profile
          WHERE (profile.value -> 'fields') ?| $3::text[])
  `,
    [orgId, module, [...names.keys(), ...names.values()]],
  );
  const blockers = uses
    .filter(({ name }) => name)
    .map(({ kind, name, owners }) =>
      owners.some((owner) => owner && hiddenModules?.includes(owner))
        ? { kind: "teamModule", name: "" }
        : { kind, name },
    );
  if (blockers.length) throw usedRefusal("apiName", "fieldRenameInUse", blockers);
  const unnamed = uses.find(({ name }) => !name);
  if (unnamed) {
    const names = {
      homePage: "Home Page Lists",
      configurationTransfer: "a pending configuration transfer",
      registrationMapping: "Deal Registration Mapping",
    };
    throw refusal("apiName", "A stored setting uses this field.", "fieldRenameSetting", {
      setting: unnamed.kind,
      settingName: names[unnamed.kind as keyof typeof names] ?? "a stored setting",
    });
  }
  const policy = policies[0]?.policy;
  if (typeof policy === "string") {
    const labels = {
      permissions: "Field Permissions",
      masking: "Field Masking",
      compliance: "Personal Data Settings",
      team: "Team Field Permissions",
    };
    throw refusal("apiName", "This field has an access policy.", "fieldRenamePolicy", {
      policy,
      policyName: labels[policy as keyof typeof labels] ?? "access settings",
    });
  }

  const name = nameAfter(rename);
  const splits = await tx.query<{ id: string; field: string | null; parts: SplitPart[] }>(
    "SELECT id, field, parts FROM split_views WHERE organization_id = $1 AND module = $2 FOR UPDATE",
    [orgId, module],
  );
  for (const split of splits.rows) {
    if (
      !(split.field !== null && names.has(split.field)) &&
      !split.parts.some(
        ({ columns, criteria }) =>
          columns?.some((column) => names.has(column)) ||
          criteriaRows(criteria ?? null).some(({ field }) => names.has(field)),
      )
    )
      continue;
    const parts = split.parts.map((part) => ({
      ...part,
      ...(part.columns ? { columns: part.columns.map(name) } : {}),
      ...(part.criteria ? { criteria: renameCriteria(part.criteria, name) } : {}),
    }));
    await tx.query(
      `UPDATE split_views SET field = $3, parts = $4::jsonb, revision = revision + 1
       WHERE organization_id = $1 AND id = $2`,
      [orgId, split.id, split.field && name(split.field), JSON.stringify(parts)],
    );
  }
  await renameInventoryTemplates(tx, orgId, rename);
  await renameTranslations(tx, orgId, rename);
}

async function renameInventoryTemplates(tx: OrgTransaction, orgId: string, rename: FieldRename) {
  const needles = [...rename.names.keys()].flatMap((field) => [
    `.${field}`,
    `${linkSource(rename.module, field)}.`,
  ]);
  const { rows } = await tx.query<{ id: string; module: string; definition: TemplateDefinition }>(
    `SELECT id, module, definition FROM inventory_templates WHERE organization_id = $1
      AND EXISTS (SELECT 1 FROM unnest($2::text[]) AS candidates(needle)
        WHERE strpos(definition::text, needle) > 0)
      ORDER BY id FOR UPDATE`,
    [orgId, needles],
  );
  const sources = new Map<string, ReadonlyMap<string, string>>();
  for (const { id, module, definition } of rows) {
    const links = sources.get(module) ?? linkSources(orgId, module);
    sources.set(module, links);
    const next = renamedTemplate(definition, module, rename, links);
    if (next === definition) continue;
    if (rename.hiddenModules?.includes(module))
      throw usedRefusal("apiName", "fieldRenameInUse", [{ kind: "teamModule", name: "" }]);
    await tx.query(
      `UPDATE inventory_templates SET definition = $3::jsonb, revision = revision + 1,
        modified_at = now() WHERE organization_id = $1 AND id = $2`,
      [orgId, id, JSON.stringify(next)],
    );
  }
}

async function renameTranslations(
  tx: OrgTransaction,
  orgId: string,
  { module, names }: FieldRename,
) {
  const renameKey = (key: string) => {
    const [kind, owner, field, ...parts] = keyParts(key);
    const to = field === undefined ? undefined : names.get(field);
    return owner === module && to !== undefined && (kind === "Fields" || kind === "PicklistValues")
      ? nameKey(kind, owner, to, ...parts)
      : key;
  };
  const renamed = (names: Record<string, unknown>) => {
    const entries = Object.entries(names);
    const next = entries.map(([key, value]) => [renameKey(key), value] as const);
    if (next.every(([key], index) => key === entries[index]?.[0])) return undefined;
    if (new Set(next.map(([key]) => key)).size !== next.length)
      throw refusal("apiName", "Translations already use this name.", "fieldRenameTranslation");
    return Object.fromEntries(next);
  };
  const languages = await tx.query<{ language: string; names: Record<string, unknown> }>(
    "SELECT language, names FROM translation_languages WHERE organization_id = $1 FOR UPDATE",
    [orgId],
  );
  for (const language of languages.rows) {
    const names = renamed(language.names);
    if (names)
      await tx.query(
        "UPDATE translation_languages SET names = $3::jsonb WHERE organization_id = $1 AND language = $2",
        [orgId, language.language, JSON.stringify(names)],
      );
  }
  // An undo of a translation import still has to operate on the same field.
  const imports = await tx.query<{ id: string; changes: Record<string, unknown>; gone: string[] }>(
    "SELECT id, changes, gone FROM translation_imports WHERE organization_id = $1 AND undone_at IS NULL FOR UPDATE",
    [orgId],
  );
  for (const entry of imports.rows) {
    const changes = renamed(entry.changes);
    const gone = entry.gone.map(renameKey);
    if (changes || gone.some((key, i) => key !== entry.gone[i]))
      await tx.query(
        "UPDATE translation_imports SET changes = $3::jsonb, gone = $4::jsonb WHERE organization_id = $1 AND id = $2",
        [orgId, entry.id, JSON.stringify(changes ?? entry.changes), JSON.stringify(gone)],
      );
  }
}
