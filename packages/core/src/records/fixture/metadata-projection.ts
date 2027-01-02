import {
  InMemorySchemaCoordinator,
  type SchemaRecordSource,
} from "../../customization/coordinator";
import { nameAfter } from "../../customization/field-rename";
import { ADDABLE_FIELD_TYPES } from "../../customization/field-types";
import {
  type CustomizationStorage,
  InMemoryCustomizationAdapter,
} from "../../customization/memory";
import { immutable, viewWithApiNames } from "../../customization/resolver";
import type {
  CustomizationField,
  CustomizationPort,
  EffectiveModuleDefinition,
  ModuleBaseline,
} from "../../customization/types";
import { errorText, NotFoundError } from "../../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../../format";
import type { Criteria, ModuleMetadata, ModuleReadProjection } from "../contract";
import { isSystemFieldId } from "../currencies";
import { DEAL_TEAM_MODULE } from "../deal-team";
import type { FieldDependency } from "../field-dependencies";
import { baselineFieldId, baselineLayoutId } from "../metadata";
import { PARTNER_CONTACT_FIELD, PARTNER_FIELD, PARTNER_LINKED_MODULES } from "../partners";
import { supportsPicklistHistory } from "../picklist-history";
import { PIPELINE_FIELD, STAGE_FIELD_ID } from "../pipelines";
import {
  isTerritoryModule,
  TERRITORY_FIELD,
  TERRITORY_FIELD_ID,
  territoryTree,
} from "../territories";
import { criteriaFields, renameCriteria } from "../validation-rules";
import { withAutoNumberChanges } from "./auto-number";
import { viewUsesField } from "./custom-views";
import { activeTeams, dealTeamFields } from "./deal-team";
import { withStageChanges } from "./deals/stage-changes";
import { renameStoredField } from "./field-rename";
import { globalSetsOf, withReplacedValues } from "./global-sets";
import type { FixtureModuleStore } from "./hooks";
import { bundleOf, hasModule, madeModulesOf, moduleNamesOf, withMadeParents } from "./made/store";
import { loadedStore, openRecordStore, readyStore } from "./open-store";
import {
  historyBundle,
  historyDefinitions,
  stageHistoryBundle,
  stageHistoryDetails,
} from "./picklist-history";
import { fixtureModules } from "./registry";
import { settleReplacedDemand } from "./sales-orders/stock";
import { settleScores, submissionsOf } from "./scoring";
import type { FixtureStore } from "./store";
import { activeTerritories } from "./territories";

const BASELINE_VERSION = "v1";
export const fixtureMetadataBaselines = (): ModuleBaseline[] =>
  Object.keys(fixtureModules).map(moduleBaseline);
/** What the modules an opened organization made started from, in menu order. */
export const madeMetadataBaselines = (orgId: string): ModuleBaseline[] =>
  madeModulesOf(loadedStore(orgId)?.made).map(([module]) => moduleBaseline(module));
/** Whether an opened organization made this module and deleted it for good. */
export const isDeletedModule = (orgId: string, module: string): boolean =>
  loadedStore(orgId)?.made.get(module)?.deletedTime !== undefined;

/** History entities follow the definition of their parent and have no editable schema. */
export function fixtureHistoryMetadata(
  orgId: string,
  parents: ReadonlyMap<string, readonly CustomizationField[]>,
): ModuleMetadata[] {
  const store = loadedStore(orgId);
  if (!store) return [];
  return [...historyDefinitions(store.customization).values()].flatMap((definition) => {
    const fields = parents.get(definition.parent);
    return fields && definition.enabled && !definition.retired
      ? [historyBundle(definition, fields).bundle.metadata]
      : [];
  });
}

export function fixtureStageHistoryMetadata(fields: readonly CustomizationField[]): ModuleMetadata {
  const bundle = fixtureModules.DealHistory;
  if (!bundle) throw new Error("Missing deal history metadata.");
  return stageHistoryBundle(bundle, stageHistoryDetails(fields)).metadata;
}

/** The fields of a module that the system writes itself: any value sent for them is refused. */
export const systemManagedFields = (module: string): ReadonlySet<string> =>
  new Set([...(bundleOf(module)?.managedFields ?? []), "Tag"]);

function moduleBaseline(module: string): ModuleBaseline {
  const bundle = bundleOf(module);
  if (!bundle) throw new NotFoundError("Module not found.");
  const { metadata } = bundle;
  const ids = new Map(
    metadata.fields.map((field) => [field.apiName, baselineFieldId(field.apiName)]),
  );
  // This explicitly declared legacy criterion is not a field or a column.
  const externalCriteriaFields = [
    "Leads",
    "Contacts",
    "Accounts",
    "Deals",
    "Campaigns",
    "Cases",
    "Solutions",
    "Products",
    "Vendors",
    "Price_Books",
  ].includes(module)
    ? ["Common_Status"]
    : module === "Events"
      ? ["Host_or_Participant"]
      : [];
  const fieldId = (name: string) => {
    const id = ids.get(name);
    if (!id) throw new Error(`Unknown baseline field reference: ${module}.${name}`);
    return id;
  };
  const criteria = (value: Criteria): Criteria =>
    "group" in value
      ? { ...value, group: value.group.map(criteria) }
      : {
          ...value,
          field: externalCriteriaFields.includes(value.field) ? value.field : fieldId(value.field),
        };
  const placed = new Set<string>();
  return {
    apiName: module,
    version: BASELINE_VERSION,
    singularLabel: metadata.singularLabel,
    pluralLabel: metadata.pluralLabel,
    fields: metadata.fields.map((field) => ({
      ...field,
      id: fieldId(field.apiName),
      lifecycle: "active" as const,
      customizable: [
        "label",
        "required",
        "readOnly",
        "maxLength",
        "picklist",
        ...((supportsPicklistHistory(module, field.apiName, field.dataType) ||
          (module === "Deals" && field.apiName === "Stage")) &&
        !bundle.childModule
          ? ["historyTracking" as const]
          : []),
        "globalSet",
        "views",
        "unique",
        "defaultValue",
        "tooltip",
        "health",
      ] as const,
      systemRequired: field.required,
      serverValue:
        (module === "Attachments" && ["File_Name", "Size", "Parent_Id"].includes(field.apiName)) ||
        bundle.managedFields.has(field.apiName) ||
        field.readOnly ||
        field.dataType === "ownerlookup",
    })),
    layouts: [
      {
        id: baselineLayoutId(module),
        label: "Default",
        isDefault: true,
        sections: metadata.layout.map((section, index) => ({
          id: `${module}:section:${index}`,
          label: section.label,
          columnCount: section.columnCount,
          fields: section.fields.map(fieldId),
          columns: section.columns.map((column) =>
            column
              .filter((name) => {
                // Calls has repeated legacy placement; membership remains unchanged.
                if (module === "Calls" && name === "Description" && placed.has(name)) return false;
                placed.add(name);
                return true;
              })
              .map(fieldId),
          ),
        })),
      },
    ],
    views: bundle.views.map((view) => ({
      ...view,
      columns: view.columns.map(fieldId),
      criteria: view.criteria ? criteria(view.criteria) : null,
      sort: view.sort ? { ...view.sort, field: fieldId(view.sort.field) } : null,
    })),
    externalCriteriaFields,
    reservedApiNames: [],
    ...((PARTNER_LINKED_MODULES as readonly string[]).includes(module)
      ? { yieldingFields: [PARTNER_FIELD, PARTNER_CONTACT_FIELD].map(fieldId) }
      : {}),
    customFieldTypes: [...ADDABLE_FIELD_TYPES],
    supportedColumnCounts: [
      ...new Set([1, 2, ...metadata.layout.map((section) => section.columnCount)]),
    ],
    capabilities: {
      ...(module === "Attachments" ? { layouts: false } : {}),
      ...(bundle.readOnly || bundle.childModule ? { picklistHistory: false } : {}),
    },
    engineCapabilities: {},
  };
}

// Pinned to globalThis like the record stores: development bundles each page and route
// separately, and they must still share one adapter per process.
const runtime = globalThis as typeof globalThis & {
  __crmFixtureSchemaCoordinator?: InMemorySchemaCoordinator;
};

const territoryFieldLists = new WeakMap<
  FixtureStore["territories"],
  readonly CustomizationField[]
>();
/** The field that shows the territories of a record; its options are the territories. */
function territoryFields(territories: FixtureStore["territories"]): readonly CustomizationField[] {
  let fields = territoryFieldLists.get(territories);
  if (!fields) {
    fields = [
      {
        id: TERRITORY_FIELD_ID,
        lifecycle: "active",
        apiName: TERRITORY_FIELD,
        label: "Territories",
        dataType: "multiselectpicklist",
        required: false,
        readOnly: true,
        unique: false,
        massUpdate: false,
        acceptsJsonArray: true,
        picklist: territoryTree(territories.values()).map(({ node }) => ({
          displayValue: node.name,
          storedValue: node.id,
        })),
        views: { view: true, create: false, edit: false, quickCreate: false },
      },
    ];
    territoryFieldLists.set(territories, fields);
  }
  return fields;
}

const joinedLists = new WeakMap<
  readonly CustomizationField[],
  WeakMap<readonly CustomizationField[], readonly CustomizationField[]>
>();
/** Both lists as one, the same one for the same two: readers go by its identity. */
function joined(
  first: readonly CustomizationField[] | undefined,
  second: readonly CustomizationField[] | undefined,
): readonly CustomizationField[] | undefined {
  if (!first || !second) return first ?? second;
  let known = joinedLists.get(first);
  if (!known) {
    known = new WeakMap();
    joinedLists.set(first, known);
  }
  let list = known.get(second);
  if (!list) {
    list = [...first, ...second];
    known.set(second, list);
  }
  return list;
}

const NO_OVERLAY: ReturnType<CustomizationStorage["modules"]> = new Map();
/**
 * Snapshots are part of the organization's record state (ADR 0020): a publication is one commit
 * in the same write queue as the records it has to fit, and it is durable when it resolves.
 */
const recordStateStorage: CustomizationStorage = {
  async open(orgId) {
    const ctx = { orgId, orgSlug: "", orgName: "", userId: "system", role: "admin" as const };
    await openRecordStore(ctx);
    // In plain memory the store is made by its first use.
    readyStore(ctx, () => new Date());
  },
  modules: (orgId) => loadedStore(orgId)?.customization ?? NO_OVERLAY,
  exists: (orgId, module) => hasModule(loadedStore(orgId)?.made, module),
  featureFields(orgId, module) {
    const store = loadedStore(orgId);
    const teams = module === DEAL_TEAM_MODULE ? activeTeams(store) : undefined;
    return joined(
      isTerritoryModule(module) && activeTerritories(store)
        ? territoryFields((store as FixtureStore).territories)
        : undefined,
      teams && dealTeamFields(teams),
    );
  },
  globalSets: (orgId) => globalSetsOf(loadedStore(orgId)?.globalSets),
  moduleNames: (orgId) => moduleNamesOf(loadedStore(orgId)?.made),
  replaceGlobalSet(orgId, id, next) {
    const store = loadedStore(orgId);
    if (!store) throw new Error("Organization records are not open.");
    const sets = new Map(store.globalSets);
    if (next?.revision) sets.set(id, immutable(next));
    else sets.delete(id);
    store.globalSets = sets;
  },
  replace(orgId, next) {
    const store = loadedStore(orgId);
    if (!store) throw new Error("Organization records are not open.");
    store.customization = next;
  },
  published(orgId, module, before, after, { renumber, replaceValues = {} }) {
    const store = loadedStore(orgId);
    const current = store?.modules.get(module);
    if (!store || !current) return;
    const retained = new Set(
      after.fields.flatMap(({ historyTracking }) =>
        historyTracking?.enabled ? [historyTracking.apiName] : [],
      ),
    );
    const removed = new Set(
      before.fields.flatMap(({ historyTracking }) =>
        historyTracking?.enabled &&
        historyTracking.apiName &&
        historyTracking.apiName !== "DealHistory" &&
        !retained.has(historyTracking.apiName)
          ? [historyTracking.apiName]
          : [],
      ),
    );
    if (removed.size) {
      const modules = new Map(store.modules);
      for (const name of removed) {
        const history = modules.get(name);
        if (history) modules.set(name, { records: new Map(), nextId: history.nextId });
      }
      store.modules = modules;
      store.deletions = new Map(
        [...store.deletions].map(([id, manifest]) => [
          id,
          { ...manifest, graph: manifest.graph.filter(({ module }) => !removed.has(module)) },
        ]),
      );
    }
    const next = withAutoNumberChanges(
      withReplacedValues(
        current,
        after.fields.flatMap(({ id, apiName }) => {
          const values = replaceValues[id];
          return values ? [{ apiName, values }] : [];
        }),
      ),
      before.fields,
      after.fields,
      renumber?.fieldIds ?? [],
      renumber?.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE,
    );
    const stages = (fields: EffectiveModuleDefinition["fields"]) =>
      fields.find((field) => field.id === STAGE_FIELD_ID)?.picklist ?? [];
    const settled =
      module === "Deals"
        ? withStageChanges(
            next,
            stages(before.fields),
            stages(after.fields),
            !before.pipelines.length && after.pipelines.length > 0,
          )
        : next;
    if (settled === current) return;
    const modules = new Map(store.modules).set(module, settled);
    settleScores({
      ...{ before: store.modules, after: modules, rules: store.scoringRules },
      history: (people) => submissionsOf(store.history, people),
      fieldsOf: () => after.fields,
      writable(name) {
        const records = new Map(modules.get(name)?.records);
        modules.set(name, { ...(modules.get(name) as FixtureModuleStore), records });
        return records;
      },
    });
    settleReplacedDemand(store.modules, modules, (rows) => store.fork(rows));
    store.modules = modules;
  },
  renameField(orgId, rename) {
    const store = loadedStore(orgId);
    if (!store) throw new Error("Organization records are not open.");
    const parent = fixtureCustomizationPort().readEffectiveSync(orgId, rename.module).fields;
    const name = nameAfter(rename);
    const withNames = parent.map((field) => ({ ...field, apiName: name(field.apiName) }));
    const columns = new Map<string, ReadonlyMap<string, string>>();
    const add = (
      module: string,
      before: ReturnType<typeof historyBundle>,
      after: ReturnType<typeof historyBundle>,
    ) => {
      const renames = new Map<string, string>();
      if (before.valueName !== after.valueName) renames.set(before.valueName, after.valueName);
      for (const from of before.followed) {
        const to = after.followed.find(({ id }) => id === from.id);
        if (to && to.name !== from.name) renames.set(from.name, to.name);
      }
      if (renames.size) columns.set(module, renames);
    };
    for (const definition of historyDefinitions(store.customization).values())
      if (definition.parent === rename.module)
        add(
          definition.apiName,
          historyBundle(definition, parent),
          historyBundle(definition, withNames),
        );
    if (rename.module === "Deals")
      add("DealHistory", stageHistoryDetails(parent), stageHistoryDetails(withNames));
    renameStoredField(store, rename, columns);
  },
  transact(orgId, work) {
    const store = loadedStore(orgId);
    if (!store) throw new Error("Organization records are not open.");
    return store.transact(work);
  },
};

/** What a publication for one module has to fit. */
export function recordSource(
  store: Pick<FixtureStore, "modules" | "views" | "kanban" | "locking" | "territories">,
  module: string,
  fieldId: (apiName: string) => string,
): SchemaRecordSource {
  return {
    records: () => {
      const current = store.modules.get(module);
      return [...(current?.records.values() ?? []), ...(current?.deletedRecords?.values() ?? [])];
    },
    dependencies: () => ({
      complete: true,
      // Built-in code can depend on any baseline field.
      fieldIds: (bundleOf(module)?.metadata.fields ?? []).map((field) => fieldId(field.apiName)),
    }),
    // Columns and sorting live without a deleted field; a filter would silently match more.
    usedBy: (apiName) => [
      ...[...store.views.values()]
        .filter((view) => viewUsesField(view, module, apiName))
        .map((view) => view.name),
      ...(store.kanban.get(module)?.views ?? [])
        .filter((view) => view.categorizeBy === apiName || view.aggregateBy === apiName)
        .map((view) => view.name),
    ],
    locksBy: (apiName) =>
      store.locking
        .get(module)
        ?.rules.some((rule) => criteriaFields(rule.criteria).includes(apiName)) ?? false,
    territoriesBy: (apiName) =>
      [...store.territories.values()].flatMap(({ name, rules }) =>
        rules[module as keyof typeof rules]?.rows.some(({ field }) => field === apiName)
          ? [name]
          : [],
      ),
  };
}

/** The one coordinator of the process; every record service validates and commits through it. */
export function fixtureSchemaCoordinator(): InMemorySchemaCoordinator {
  runtime.__crmFixtureSchemaCoordinator ??= new InMemorySchemaCoordinator(
    new InMemoryCustomizationAdapter(
      {
        version: BASELINE_VERSION,
        has: (module) => bundleOf(module) !== undefined,
        load: moduleBaseline,
      },
      recordStateStorage,
    ),
    (orgId, module) => {
      const store = loadedStore(orgId);
      return store && recordSource(store, module, baselineFieldId);
    },
  );
  return runtime.__crmFixtureSchemaCoordinator;
}
export function fixtureCustomizationPort(): InMemoryCustomizationAdapter {
  return fixtureSchemaCoordinator().metadata;
}

/** The active rules of a module as its records use them, by API name; nothing when it has none. */
export function activeRules(
  effective: Pick<
    EffectiveModuleDefinition,
    "fields" | "layouts" | "validationRules" | "layoutRules" | "fieldDependencies" | "pipelines"
  >,
): Pick<ModuleMetadata, "validationRules" | "layoutRules" | "fieldDependencies"> {
  const names = new Map(effective.fields.map((field) => [field.id, field.apiName]));
  const name = (id: string) => names.get(id) ?? id;
  const validationRules = effective.validationRules.flatMap((rule) =>
    rule.active
      ? [
          {
            id: rule.id,
            field: name(rule.field),
            criteria: renameCriteria(rule.criteria, name),
            message: rule.message,
            executesOn: rule.executesOn,
          },
        ]
      : [],
  );
  const sections = new Map(
    effective.layouts[0]?.sections.map((section) => [section.id, section.fields.map(name)]),
  );
  const layoutRules = effective.layoutRules.flatMap((rule) =>
    rule.active
      ? [
          {
            id: rule.id,
            name: rule.name,
            primaryField: name(rule.primaryField),
            conditions: rule.conditions.map((condition) => ({
              criteria: renameCriteria(condition.criteria, name),
              showFields: condition.showFields.map(name),
              showSections: condition.showSections.map((id) => ({
                id,
                fields: sections.get(id) ?? [],
              })),
              requireFields: condition.requireFields.map(name),
            })),
          },
        ]
      : [],
  );
  const fieldDependencies: FieldDependency[] = effective.fieldDependencies.map(
    ({ parent, child, values }) => ({ parent: name(parent), child: name(child), values }),
  );
  if (effective.pipelines.length)
    fieldDependencies.push({
      parent: PIPELINE_FIELD,
      child: "Stage",
      values: Object.fromEntries(
        effective.pipelines.map(({ storedValue, stages }) => [storedValue, stages]),
      ),
      ordered: true,
    });
  return {
    ...(validationRules.length ? { validationRules } : {}),
    ...(layoutRules.length ? { layoutRules } : {}),
    ...(fieldDependencies.length ? { fieldDependencies } : {}),
  };
}

export async function readFixtureModuleProjection(
  orgId: string,
  module: string,
  port?: CustomizationPort,
): Promise<ModuleReadProjection> {
  const bundle = bundleOf(module);
  if (!bundle) throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
  try {
    const effective = await (port ?? fixtureCustomizationPort()).readEffective(orgId, module);
    const baselineIds = new Set(
      bundle.metadata.fields.map((field) => baselineFieldId(field.apiName)),
    );
    const stages =
      module === "DealHistory"
        ? (
            await (port ?? fixtureCustomizationPort())
              .readEffective(orgId, "Deals")
              .catch((error: unknown) => {
                // A port of single modules may not know the deals.
                if (error instanceof NotFoundError) return undefined;
                throw error;
              })
          )?.fields.find((field) => field.id === STAGE_FIELD_ID)?.picklist
        : undefined;
    const active = effective.fields
      .filter((field) => field.lifecycle === "active")
      .map(({ lifecycle: _, ...field }) => ({
        ...field,
        // The history of stages calls them what the deals call them now.
        ...(stages && field.picklist ? { picklist: stages } : {}),
        custom: !baselineIds.has(field.id) && !isSystemFieldId(field.id),
      }));
    const fields = withMadeParents(module, active, loadedStore(orgId)?.made);
    const apiNames = new Map(fields.map((field) => [field.id, field.apiName]));
    const apiName = (id: string) => {
      const name = apiNames.get(id);
      if (!name) throw new Error("Unresolved effective field reference.");
      return name;
    };
    const layout = effective.layouts[0];
    if (!layout || effective.layouts.length !== 1 || !layout.isDefault)
      throw new Error("Missing default layout.");
    return {
      apiName: effective.apiName,
      singularLabel: effective.singularLabel,
      pluralLabel: effective.pluralLabel,
      businessCardFields:
        effective.businessCard?.fields.map(apiName) ??
        bundle.metadata.businessCardFields.filter((name) =>
          fields.some((field) => field.apiName === name),
        ),
      ...(effective.businessCard ? { businessCard: { shown: effective.businessCard.shown } } : {}),
      ...(effective.relatedListColumns ? { relatedListColumns: effective.relatedListColumns } : {}),
      ...(effective.relatedListSorts ? { relatedListSorts: effective.relatedListSorts } : {}),
      fields,
      layoutId: layout.id,
      revision: `${effective.baselineVersion}:${effective.revision}`,
      // Preserve legacy wire placement only when the snapshot inherits layout.
      ...(effective.arrangesLayout ? { layoutArranged: true as const } : {}),
      layout: effective.inheritsBaselineLayouts
        ? structuredClone(bundle.metadata.layout)
        : layout.sections.map((section) => ({
            id: section.id,
            label: section.label,
            columnCount: section.columnCount,
            columns: section.columns.map((column) => column.map(apiName)),
            fields: section.fields.map(apiName),
          })),
      views: effective.views.map((view) => viewWithApiNames(effective, view)),
      ...activeRules(effective),
    };
  } catch (cause) {
    // Invalid stored customization is a server failure, never client validation.
    throw new Error("Effective metadata resolution failed.", { cause });
  }
}
