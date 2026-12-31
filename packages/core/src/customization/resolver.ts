import { isDeepStrictEqual } from "node:util";
import { isMarkableAsHealth } from "../compliance/model";
import { errorText, ValidationError } from "../errors";
import { addressPartNames, isAddress, MAX_ADDRESS_API_NAME } from "../records/address-fields";
import { assertRefreshLimit, orderedFormulas } from "../records/calculated";
import type { Criteria, FieldDefinition, ListView } from "../records/contract";
import { isCalculated } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { NOW_DEFAULT, TODAY_DEFAULT } from "../records/field-defaults";
import { canDepend, parentChoices } from "../records/field-dependencies";
import { isFileField, MAX_FILE_FIELDS, maxFilesOf } from "../records/files";
import { validateCriteria } from "../records/fixture/query";
import { validateInput } from "../records/fixture/validation";
import { FORMULA_RETURN_TYPES, FormulaError } from "../records/formula";
import { isMadeModule, withPlural } from "../records/made-modules";
import { isMultiLookup, MAX_MULTI_LOOKUPS } from "../records/multi-lookup";
import { PIPELINE_FIELD_ID, STAGE_FIELD_ID } from "../records/pipelines";
import { isReservedFieldName } from "../records/reserved-names";
import { MAX_ROLLUPS, NO_ROLLUP_MODULES } from "../records/rollup";
import {
  isSubform,
  MAX_FIXED_ROWS,
  MAX_SUBFORM_COLUMNS,
  MAX_SUBFORMS,
  NO_SUBFORM_MODULES,
  SUBFORM_TITLE_TYPES,
  subformColumns,
} from "../records/subform";
import { criteriaFields, renameCriteria, ruleFields } from "../records/validation-rules";
import { addressPartsOf } from "./address-fields";
import {
  ADDABLE_FIELD_TYPES,
  DECIMAL_TYPES,
  DEFAULTLESS_TYPES,
  MAX_RADIO_OPTIONS,
  UNIQUE_TYPES,
} from "./field-types";
import { canUseSet, type GlobalSets, noneOf, READY_SETS, setOptions } from "./global-sets";
import { isArranged } from "./layout-placement";
import { atField, type RefusalKey, refusal, refusalAt, refusalText } from "./refusals";
import { baselineSchema, comparatorSchema, parse, snapshotSchema } from "./schema";
import type {
  CustomizationField,
  CustomizationSnapshot,
  EffectiveModuleDefinition,
  FieldDependencyDefinition,
  LayoutDefinition,
  ModuleBaseline,
  SavedViewDefinition,
} from "./types";

export function invalid(message: string, code: RefusalKey = "invalidChange"): never {
  throw refusal("customization", message, code);
}
/** Reject a view and name the offending field so it is never silently dropped. */
export function invalidView(message: string, field: string): never {
  throw new ValidationError(
    { customization: [errorText("invalidChange", message)], view_field: [field] },
    refusalText("invalidChange"),
  );
}
export function unique(values: readonly string[], label: string, code?: RefusalKey): void {
  if (new Set(values).size !== values.length) invalid(`Duplicate ${label}.`, code);
}
export function immutable<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
export function emptySnapshot(baseline: ModuleBaseline): CustomizationSnapshot {
  return { baselineVersion: baseline.version, revision: 0, fields: [], fieldPatches: {} };
}

/** Translate and validate every reference without broadening unknown criteria. */
export function viewWithApiNames(
  effective: Pick<EffectiveModuleDefinition, "fields" | "externalCriteriaFields">,
  view: SavedViewDefinition,
): ListView {
  const active = new Map(
    effective.fields
      .filter((field) => field.lifecycle === "active")
      .map((field) => [field.id, field]),
  );
  const queryFields = new Map([...active.values()].map((field) => [field.apiName, field]));
  const apiName = (id: string): string => {
    const field = active.get(id);
    if (!field) invalidView(`View references an inactive or unknown field: ${id}.`, id);
    return field.apiName;
  };
  const translateCriteria = (criteria: Criteria): Criteria => {
    if ("group" in criteria) return { ...criteria, group: criteria.group.map(translateCriteria) };
    if (active.has(criteria.field)) {
      const translated = { ...criteria, field: apiName(criteria.field) };
      validateCriteria(translated, queryFields);
      return translated;
    }
    if (!effective.externalCriteriaFields.includes(criteria.field))
      invalidView(
        `View criterion references an inactive or unknown field: ${criteria.field}.`,
        criteria.field,
      );
    parse(comparatorSchema, criteria.comparator);
    return criteria;
  };
  return {
    ...view,
    columns: view.columns.map(apiName),
    sort: view.sort ? { ...view.sort, field: apiName(view.sort.field) } : null,
    criteria: view.criteria ? translateCriteria(view.criteria) : null,
  };
}

/** Fields of these types cannot decide a rule: there is nothing to compare. */
const unruled = (field: CustomizationField | undefined): boolean =>
  !field || field.apiName === "Tag" || UNRULED_TYPES.has(field.dataType);
const UNRULED_TYPES: ReadonlySet<string> = new Set([
  "subform",
  "address",
  "profileimage",
  "ALARM",
  "RRULE",
  "multireminder",
  "multi_module_lookup",
]);

export const MAX_RULES = 50;
export const MAX_RULE_CONDITIONS = 25;

/** Checks the condition of a rule against the active fields, by id. */
export function assertRuleCriteria(
  criteria: Criteria,
  active: ReadonlyMap<string, CustomizationField>,
  max = MAX_RULE_CONDITIONS,
): void {
  const leaves = criteriaRows(criteria);
  if (leaves.length > max)
    throw refusal("criteria", "Too many conditions.", "ruleConditionLimit", { max: String(max) });
  for (const leaf of leaves) {
    if (unruled(active.get(leaf.field)))
      throw refusal("criteria", `Unusable field: ${leaf.field}.`, "ruleField");
  }
  const byName = new Map([...active.values()].map((field) => [field.apiName, field]));
  try {
    validateCriteria(
      renameCriteria(criteria, (id) => active.get(id)?.apiName ?? id),
      byName,
    );
  } catch {
    throw refusal("criteria", "Unknown comparator or value.", "ruleConditions");
  }
}

function assertValidationRules(
  rules: CustomizationSnapshot["validationRules"] = [],
  active: ReadonlyMap<string, CustomizationField>,
  known: readonly CustomizationField[],
): void {
  unique(
    rules.map((rule) => rule.id),
    "rule identity",
  );
  if (rules.length > MAX_RULES)
    throw refusal("customization", "Too many rules.", "ruleLimit", { max: String(MAX_RULES) });
  for (const rule of rules) {
    if (ruleFields(rule).some((id) => !active.has(id) && known.some((field) => field.id === id)))
      throw refusal("customization", "Used by a validation rule.", "usedByValidationRule", {
        field: known.find((field) => field.id === rule.field)?.label ?? "",
      });
    const shownAt = active.get(rule.field);
    if (!shownAt || unruled(shownAt) || isCalculated(shownAt))
      throw refusal("field", "Unusable field.", "ruleField");
    assertRuleCriteria(rule.criteria, active);
  }
}

/** The reference does not let these types decide a layout. */
const NO_PRIMARY_TYPES: ReadonlySet<string> = new Set([
  "ownerlookup",
  "autonumber",
  "lookup",
  "multiselectlookup",
  "textarea",
  "address",
  "fileupload",
]);
export const MAX_LAYOUT_RULES = 10;
export const MAX_LAYOUT_RULE_CONDITIONS = 25;
export const MAX_LAYOUT_RULE_CRITERIA = 5;

function assertLayoutRules(
  rules: CustomizationSnapshot["layoutRules"] = [],
  active: ReadonlyMap<string, CustomizationField>,
  known: readonly CustomizationField[],
  layout: LayoutDefinition | undefined,
): void {
  unique(
    rules.map((rule) => rule.id),
    "rule identity",
  );
  if (rules.length > MAX_LAYOUT_RULES)
    throw refusal("customization", "Too many rules.", "ruleLimit", {
      max: String(MAX_LAYOUT_RULES),
    });
  const sections = new Map(layout?.sections.map((section) => [section.id, section]));
  for (const rule of rules) {
    const { conditions, name, primaryField } = rule;
    const shown = (condition: (typeof conditions)[number]) => [
      ...condition.showFields,
      ...condition.showSections.flatMap((id) => sections.get(id)?.fields ?? []),
    ];
    const used = [
      primaryField,
      ...conditions.flatMap((condition) => [
        ...criteriaFields(condition.criteria),
        ...condition.showFields,
        ...condition.requireFields,
      ]),
    ];
    if (
      used.some((id) => !active.has(id) && known.some((field) => field.id === id)) ||
      conditions.some((condition) => condition.showSections.some((id) => !sections.has(id)))
    )
      throw refusal("customization", "Used by a layout rule.", "usedByLayoutRule", { rule: name });
    const primary = active.get(primaryField);
    // A form cannot work a calculated field out, so it could not follow the rule.
    if (
      conditions.some((condition) =>
        criteriaFields(condition.criteria).some((id) => isCalculated(active.get(id) ?? {})),
      )
    )
      throw refusal("conditions", "Calculated field.", "ruleField");
    if (
      unruled(primary) ||
      isCalculated(primary ?? {}) ||
      NO_PRIMARY_TYPES.has(primary?.dataType ?? "")
    )
      throw refusal("primaryField", "Unusable field.", "layoutRulePrimary");
    if (conditions.length > MAX_LAYOUT_RULE_CONDITIONS)
      throw refusal("conditions", "Too many conditions.", "ruleConditionLimit", {
        max: String(MAX_LAYOUT_RULE_CONDITIONS),
      });
    for (const condition of conditions) {
      assertRuleCriteria(condition.criteria, active, MAX_LAYOUT_RULE_CRITERIA);
      if (!criteriaFields(condition.criteria).includes(primaryField))
        throw refusal("conditions", "Primary field unused.", "layoutRulePrimaryUnused");
      if (
        !condition.showFields.length &&
        !condition.showSections.length &&
        !condition.requireFields.length
      )
        throw refusal("conditions", "No action.", "layoutRuleActions");
      for (const id of shown(condition)) {
        const field = active.get(id);
        // Hiding the field that decides would leave no way to show it again.
        if (!field || field.required || id === primaryField)
          throw refusal("conditions", "Cannot be hidden.", "layoutRuleHides", {
            rule: name,
            field: field?.label ?? id,
          });
      }
      for (const id of condition.requireFields) {
        const field = active.get(id);
        // Fields the server keeps are on no form.
        const entered = field && !field.readOnly && (field.views.create || field.views.edit);
        if (!entered || unruled(field))
          throw refusal("conditions", "Cannot be required.", "layoutRuleRequires", {
            rule: name,
            field: field?.label ?? id,
          });
      }
    }
  }
}

/** Checks the mappings and leaves out options that no longer exist. */
function resolvedDependencies(
  dependencies: CustomizationSnapshot["fieldDependencies"] = [],
  active: ReadonlyMap<string, CustomizationField>,
  known: readonly CustomizationField[],
  module: string,
): readonly FieldDependencyDefinition[] {
  unique(
    dependencies.map((dependency) => dependency.id),
    "dependency identity",
  );
  const parentOf = new Map<string, string>();
  const resolved = dependencies.map((dependency) => {
    const parent = active.get(dependency.parent);
    const child = active.get(dependency.child);
    const label = (id: string) => known.find((field) => field.id === id)?.label ?? id;
    const names = { parent: label(dependency.parent), child: label(dependency.child) };
    const retired = (id: string) => !active.has(id) && known.some((field) => field.id === id);
    if (retired(dependency.parent) || retired(dependency.child))
      throw refusal("customization", "Used by a dependency.", "usedByDependency", names);
    if (
      !parent ||
      !child ||
      parent === child ||
      !canDepend(module, parent, "parent") ||
      !canDepend(module, child, "child")
    )
      throw refusal("child", "Unusable fields.", "dependencyField");
    if (parentOf.has(child.id))
      throw refusal("child", "Already depends.", "dependencyTaken", names);
    parentOf.set(child.id, parent.id);
    const offered = new Set(child.picklist?.map((option) => option.storedValue));
    const rows = new Set(parentChoices(parent).map((option) => option.storedValue));
    return {
      ...dependency,
      values: Object.fromEntries(
        Object.entries(dependency.values).flatMap(([value, mapped]) => {
          const kept = mapped.filter((item) => offered.has(item));
          return rows.has(value) && kept.length ? [[value, kept] as const] : [];
        }),
      ),
    };
  });
  for (const start of parentOf.keys()) {
    const seen = new Set<string>();
    for (let id: string | undefined = start; id; id = parentOf.get(id)) {
      if (seen.has(id)) throw refusal("child", "Circular.", "dependencyLoop");
      seen.add(id);
    }
  }
  return resolved;
}

/** Pipelines and the options of their field are written together; a mismatch is a broken write. */
function assertPipelines(
  pipelines: CustomizationSnapshot["pipelines"] = [],
  active: ReadonlyMap<string, CustomizationField>,
): void {
  const field = active.get(PIPELINE_FIELD_ID);
  if (!pipelines.length && !field) return;
  const stages = new Set(active.get(STAGE_FIELD_ID)?.picklist?.map((option) => option.storedValue));
  unique(
    pipelines.map((pipeline) => pipeline.id),
    "pipeline identity",
  );
  for (const pipeline of pipelines)
    for (const stage of pipeline.stages)
      if (!stages.has(stage))
        throw refusal("stages", "Used by a pipeline.", "usedByPipeline", {
          stage,
          pipeline: pipeline.name,
        });
  if (
    pipelines.filter((pipeline) => pipeline.isDefault).length !== 1 ||
    field?.picklist?.map((option) => option.storedValue).join("\n") !==
      pipelines.map((pipeline) => pipeline.storedValue).join("\n")
  )
    invalid("Pipelines do not match their field.");
}

function assertDefault(field: CustomizationField): void {
  if (DEFAULTLESS_TYPES.has(field.dataType))
    invalid("This field type has no default value.", "defaultMisfit");
  const value = field.defaultValue ?? null;
  if (value === TODAY_DEFAULT && field.dataType === "date") return;
  if (value === NOW_DEFAULT && field.dataType === "datetime") return;
  try {
    validateInput(
      { [field.apiName]: value },
      true,
      [{ ...field, readOnly: false, required: false }],
      new Set(),
    );
  } catch {
    throw refusal("defaultValue", "The default value does not fit the field.", "defaultMisfit");
  }
}

/** Every formula can be worked out from fields in use, and none from its own result. */
function assertFormulas(
  fields: readonly CustomizationField[],
  known: readonly CustomizationField[],
  module: string,
): void {
  const refuse = (field: FieldDefinition, error: FormulaError): never => {
    const retired = known.find(
      ({ apiName, lifecycle }) =>
        lifecycle === "retired" && apiName === error.values.field?.split(".").pop(),
    );
    if (error.key === "formulaField" && retired)
      throw refusal(retired.apiName, "Used by a formula.", "usedByFormula", { field: field.label });
    throw refusalAt(field.apiName, "formula", error.message, error.key, error.values);
  };
  for (const field of fields) {
    if (!isCalculated(field)) continue;
    atField(field.id, () => {
      if (field.formula && field.rollup) invalid("A field is worked out in one way.");
      if (field.formula && !(FORMULA_RETURN_TYPES as readonly string[]).includes(field.dataType))
        invalid("Unsupported formula return type.");
      if (field.required || !field.readOnly || field.unique || field.massUpdate || field.percent)
        invalid("Calculated values are given by the system.");
      if (field.defaultValue != null || field.maxLength !== undefined)
        invalid("A calculated field has no default value or length.");
    });
  }
  const rollups = fields.filter((field) => field.rollup && !field.rollup.subform);
  if (rollups.length && NO_ROLLUP_MODULES.has(module))
    throw refusalAt(rollups[0]?.id ?? "", "rollup", "Activities have no rollups.", "rollupModule");
  if (rollups.length > MAX_ROLLUPS)
    throw refusalAt(rollups[MAX_ROLLUPS]?.id ?? "", "rollup", "Too many rollups.", "rollupLimit", {
      max: String(MAX_ROLLUPS),
    });
  orderedFormulas(fields, module, refuse);
  try {
    assertRefreshLimit(fields);
  } catch (error) {
    if (error instanceof FormulaError) refuse({} as FieldDefinition, error);
    throw error;
  }
}

function assertMultiLookups(fields: readonly CustomizationField[], module: string): void {
  const lookups = fields.filter(isMultiLookup);
  if (lookups.length > MAX_MULTI_LOOKUPS)
    throw refusalAt(
      lookups[MAX_MULTI_LOOKUPS]?.id ?? "",
      "dataType",
      "Too many multi-select lookups.",
      "multiLookupLimit",
      {
        max: String(MAX_MULTI_LOOKUPS),
      },
    );
  const self = lookups.filter((field) => field.lookup?.module === module)[1];
  if (self)
    throw refusalAt(self.id, "lookup", "Second lookup to its own module.", "multiLookupSelf");
}

/** Whether the field says how many files it holds, within what its type allows. */
const uploadFits = (field: Pick<FieldDefinition, "dataType" | "upload">) =>
  isFileField(field)
    ? field.upload !== undefined && field.upload.maxFiles <= maxFilesOf(field.dataType)
    : field.upload === undefined;

function assertFileFields(fields: readonly CustomizationField[]): void {
  for (const [dataType, key] of [
    ["imageupload", "imageFieldLimit"],
    ["fileupload", "fileFieldLimit"],
  ] as const) {
    const excess = fields.filter((field) => field.dataType === dataType)[MAX_FILE_FIELDS];
    if (excess)
      throw refusalAt(excess.id, "dataType", "Too many file fields.", key, {
        max: String(MAX_FILE_FIELDS),
      });
  }
  for (const field of fields)
    if (!uploadFits(field))
      throw refusalAt(field.id, "upload", "Unusable number of files.", "uploadLimit", {
        max: String(maxFilesOf(field.dataType)),
      });
}

/** Every subform has usable columns, and every fixed row a value for each given column. */
function assertSubforms(fields: readonly CustomizationField[], module: string): void {
  const subforms = fields.filter(isSubform);
  if (!subforms.length) return;
  if (NO_SUBFORM_MODULES.has(module))
    throw refusalAt(subforms[0]?.id ?? "", "dataType", "No subforms here.", "subformModule");
  if (subforms.length > MAX_SUBFORMS)
    throw refusalAt(
      subforms[MAX_SUBFORMS]?.id ?? "",
      "dataType",
      "Too many subforms.",
      "subformLimit",
      { max: String(MAX_SUBFORMS) },
    );
  for (const { id, subform } of subforms) {
    atField(id, () => {
      const { columns } = subform;
      if (!columns.length || columns.length > MAX_SUBFORM_COLUMNS)
        throw refusal("subform", "Unusable number of columns.", "subformColumns", {
          max: String(MAX_SUBFORM_COLUMNS),
        });
      const names = columns.map((column) => column.apiName.toLowerCase());
      const gone = new Set(["id", ...(subform.removed ?? []).map((name) => name.toLowerCase())]);
      if (new Set(names).size !== names.length || names.some((name) => gone.has(name)))
        throw refusal("subform", "Repeated column.", "subformColumnTaken");
      const fixed = subform.type === "fixed";
      for (const column of columns) {
        const { dataType, formula, given } = column;
        const options = column.picklist?.map((option) => option.storedValue) ?? [];
        const choice = dataType === "picklist" || dataType === "multiselectpicklist";
        const fits =
          choice === options.length > 0 &&
          new Set(options).size === options.length &&
          (dataType === "lookup") === (column.lookup !== undefined) &&
          (!formula || (FORMULA_RETURN_TYPES as readonly string[]).includes(dataType)) &&
          !(formula && (column.required || column.maxLength || formula.autoRefresh)) &&
          (!given || (fixed && dataType === "picklist" && !column.required)) &&
          uploadFits(column) &&
          (!column.percent || dataType === "double") &&
          (column.decimalPlaces === undefined || DECIMAL_TYPES.has(dataType));
        if (!fits)
          throw refusal("subform", "Unusable column.", "subformColumn", { field: column.label });
      }
      const definitions = subformColumns({ subform });
      orderedFormulas(definitions, module, (_field, error) => {
        throw refusal("formula", error.message, error.key, error.values);
      });
      const entered = columns.filter((column) => !column.given && !column.formula);
      const given = columns.filter((column) => column.given);
      const rows = subform.rows ?? [];
      const rowsFit = fixed
        ? given.length > 0 &&
          rows.length >= 1 &&
          rows.length <= MAX_FIXED_ROWS &&
          new Set(rows.map((row) => row.id)).size === rows.length &&
          rows.every(
            ({ values }) =>
              Object.keys(values).length === given.length &&
              given.every(({ apiName, picklist }) =>
                picklist?.some((option) => option.storedValue === values[apiName]),
              ),
          )
        : !subform.rows;
      if (!rowsFit)
        throw refusal("subform", "Unusable rows.", "subformRows", { max: String(MAX_FIXED_ROWS) });
      const bulk = columns.find((column) => column.apiName === subform.bulkAdd);
      const title = columns.find((column) => column.apiName === subform.title);
      if (
        !entered.length ||
        (subform.bulkAdd !== undefined && (fixed || bulk?.dataType !== "lookup")) ||
        (subform.title !== undefined && !SUBFORM_TITLE_TYPES.has(title?.dataType ?? ""))
      )
        throw refusal("subform", "Unusable choice.", "subformChoice");
    });
  }
}

const NO_SETS: GlobalSets = new Map();

/** The field with what it offers, which for a field on a set is what the set holds now. */
function withSetValues(field: CustomizationField, sets: GlobalSets): CustomizationField {
  if (!field.globalSet) return field;
  const set = sets.get(field.globalSet);
  if (!set) {
    // The built-in list of a field whose ready set is not loaded, as in the catalogue of screens.
    if (field.picklist?.length && READY_SETS.has(field.globalSet)) return field;
    throw refusal("globalSet", "Unknown global set.", "globalSetMissing");
  }
  if (!canUseSet(field)) throw refusal("globalSet", "Unusable field.", "globalSetField");
  const picklist = [...noneOf(field.picklist), ...setOptions(set)];
  return { ...field, picklist, ...(set.alphabetical ? { alphabetical: true as const } : {}) };
}

/** A default that left the set is no default any more; the set does not wait for its fields. */
function offeredDefault({ defaultValue, globalSet, picklist }: CustomizationField) {
  if (!globalSet || defaultValue == null) return defaultValue;
  const offered = new Set<unknown>(picklist?.map(({ storedValue }) => storedValue));
  if (!Array.isArray(defaultValue)) return offered.has(defaultValue) ? defaultValue : undefined;
  const kept = defaultValue.filter((value) => offered.has(value));
  return kept.length ? kept : undefined;
}

/** The baseline without the later fields whose names the organization took before they came. */
export function yieldedBaseline(
  baseline: ModuleBaseline,
  own: readonly Pick<CustomizationField, "apiName">[],
): ModuleBaseline {
  const yielding = new Set(baseline.yieldingFields);
  const names = new Set(own.map((field) => field.apiName));
  if (!baseline.fields.some(({ id, apiName }) => yielding.has(id) && names.has(apiName)))
    return baseline;
  const kept = (ids: readonly string[]) => ids.filter((id) => !yielding.has(id));
  return {
    ...baseline,
    fields: baseline.fields.filter(({ id }) => !yielding.has(id)),
    layouts: baseline.layouts.map((layout) => ({
      ...layout,
      sections: layout.sections
        .map((section) => ({
          ...section,
          fields: kept(section.fields),
          columns: section.columns.map(kept),
        }))
        .filter(
          (section, index) => section.fields.length || !layout.sections[index]?.fields.length,
        ),
    })),
  };
}

/** Pure resolution; no cache, clock, tenant state or input mutation. */
export function resolveEffectiveModule(
  baselineInput: ModuleBaseline,
  overlayInput?: CustomizationSnapshot,
  sets: GlobalSets = NO_SETS,
): EffectiveModuleDefinition {
  const baseline = parse(baselineSchema, baselineInput);
  const overlay = parse(snapshotSchema, overlayInput ?? emptySnapshot(baseline));
  if (overlay.baselineVersion !== baseline.version) invalid("Baseline version mismatch.");
  for (const field of baseline.fields) {
    if (field.systemRequired && !field.required)
      invalid("System-required baseline field must be required.");
  }
  const allFields = [...baseline.fields, ...overlay.fields];
  const knownFields = [...allFields, ...overlay.fields.flatMap(addressPartsOf)];
  unique(
    knownFields.map((field) => field.id),
    "field identity",
  );
  unique(
    [...allFields.map((field) => field.apiName), ...baseline.reservedApiNames],
    "API name",
    "fieldNameTaken",
  );
  const reserved = new Set(
    [
      ...allFields.filter((field) => !isAddress(field)).map((field) => field.apiName),
      ...baseline.reservedApiNames,
      ...baseline.externalCriteriaFields,
    ].map((name) => name.toLowerCase()),
  );
  for (const field of overlay.fields.filter(isAddress)) {
    atField(field.id, () => {
      const names = [field.apiName, ...addressPartNames(field.apiName)];
      if (names.some(isReservedFieldName))
        invalid("The server uses this API name.", "fieldNameReserved");
      for (const name of names) {
        const folded = name.toLowerCase();
        if (reserved.has(folded)) invalid("Duplicate address API name.", "fieldNameTaken");
        reserved.add(folded);
      }
    });
  }
  unique(baseline.externalCriteriaFields, "external criterion field");
  const reservedReferences = new Set([
    ...allFields.flatMap((field) => [field.id, field.apiName]),
    ...baseline.reservedApiNames,
  ]);
  for (const name of baseline.externalCriteriaFields)
    if (reservedReferences.has(name))
      invalid("External criterion field collides with a reserved name.");
  for (const field of overlay.fields) {
    atField(field.id, () => {
      if (
        !(ADDABLE_FIELD_TYPES as readonly string[]).includes(field.dataType) ||
        !baseline.customFieldTypes.includes(field.dataType)
      )
        invalid("Unsupported custom field type.");
      if (isAddress(field) && field.apiName.length > MAX_ADDRESS_API_NAME)
        invalid("Address API name is too long.");
      const multiple = isMultiLookup(field);
      if (
        (multiple || field.dataType === "lookup") !== (field.lookup !== undefined) ||
        field.lookup?.modules
      )
        invalid("A lookup field needs exactly one target module.", "lookupTarget");
      if (
        (multiple ||
          field.dataType === "multiselectpicklist" ||
          field.dataType === "subform" ||
          isFileField(field)) !==
        (field.acceptsJsonArray === true)
      )
        invalid("Only multi-select fields, subforms and files hold lists.");
      if (multiple !== (field.relatedLabel !== undefined))
        invalid("A multi-select lookup needs a label in the related module.");
      if ((field.dataType === "subform") !== (field.subform !== undefined))
        throw refusal("subform", "A subform needs its fields.", "subformColumns", {
          max: String(MAX_SUBFORM_COLUMNS),
        });
      if (field.subform && field.massUpdate) invalid("A subform has no mass update.");
      if (isFileField(field) && field.massUpdate) invalid("Files have no mass update.");
      if (multiple && field.massUpdate) invalid("A multi-select lookup has no mass update.");
      if (
        ["picklist", "multiselectpicklist"].includes(field.dataType) &&
        !field.picklist?.length &&
        !field.globalSet
      )
        invalid("A pick list needs at least one option.", "optionsMissing");
      if ((field.dataType === "autonumber") !== (field.autoNumber !== undefined))
        invalid("An auto number field needs its format.");
      if (field.dataType === "autonumber" && (!field.readOnly || field.required))
        invalid("Auto numbers are given by the system.");
      if (field.percent && field.dataType !== "double")
        invalid("Percent applies to decimal fields.");
    });
  }
  const byId = new Map(allFields.map((field) => [field.id, field]));
  const baselineById = new Map(baseline.fields.map((field) => [field.id, field]));
  for (const [fieldId, patch] of Object.entries(overlay.fieldPatches)) {
    atField(fieldId, () => {
      const field = byId.get(fieldId);
      if (field?.lifecycle !== "active") invalid("Patch references an inactive or unknown field.");
      const original = baselineById.get(fieldId);
      for (const property of Object.keys(patch)) {
        if (original && !original.customizable.includes(property as keyof typeof patch)) {
          invalid("Field property is protected by the baseline.", "fieldProtected");
        }
      }
      if (original?.systemRequired && patch.required === false)
        invalid("Cannot relax a system-required field.", "fieldProtected");
      if (original?.readOnly && patch.readOnly === false)
        invalid("Cannot make a system-owned field writable.", "fieldProtected");
      if (original?.maxLength && patch.maxLength && patch.maxLength > original.maxLength) {
        invalid("Cannot relax a baseline length invariant.", "fieldProtected");
      }
      if (patch.subform && patch.subform.type !== field.subform?.type)
        invalid("The type of a subform is fixed.", "subformType");
      const { globalSet = patch.picklist ? null : (field.globalSet ?? null), ...changes } = patch;
      const { globalSet: _, ...kept } = field;
      byId.set(fieldId, { ...kept, ...changes, ...(globalSet ? { globalSet } : {}) });
    });
  }
  const fields: CustomizationField[] = [];
  for (const own of byId.values()) {
    // A deleted field keeps the list it had.
    const valued = own.lifecycle === "active" ? withSetValues(own, sets) : own;
    const { defaultValue: _, ...rest } = valued;
    const settled = offeredDefault(valued);
    const field: CustomizationField =
      settled === undefined ? rest : { ...rest, defaultValue: settled };
    atField(field.id, () => {
      if (field.picklist) {
        if (field.dataType !== "picklist" && field.dataType !== "multiselectpicklist")
          invalid("Picklist constraint on an unsupported type.");
        unique(
          field.picklist.map((option) => option.storedValue),
          "picklist value",
          "optionRepeated",
        );
      }
      // Only what the organization changed: the baseline keeps its own exceptions.
      const changed = overlay.fieldPatches[field.id] ?? (baselineById.has(field.id) ? {} : field);
      if (
        isAddress(field) &&
        (field.unique ||
          field.massUpdate ||
          field.views.quickCreate ||
          field.defaultValue != null ||
          field.maxLength !== undefined ||
          field.decimalPlaces !== undefined ||
          field.autoNumber ||
          field.radio ||
          field.formula ||
          field.rollup ||
          field.health)
      )
        invalid("Unsupported address property.");
      if (field.lifecycle === "active" && changed.unique && !UNIQUE_TYPES.has(field.dataType))
        invalid("This field type cannot be unique.", "uniqueUnsupported");
      if (field.autoNumber && field.dataType !== "autonumber")
        invalid("Only an auto number has a number format.");
      if (field.lifecycle === "active" && field.radio) {
        if (field.dataType !== "picklist") invalid("Only a pick list can show radio buttons.");
        if ((field.picklist?.length ?? 0) > MAX_RADIO_OPTIONS)
          throw refusal("picklist", "Too many options.", "radioLimit", {
            max: String(MAX_RADIO_OPTIONS),
          });
      }
      if (changed.decimalPlaces !== undefined && !DECIMAL_TYPES.has(field.dataType))
        invalid("Decimal places need a decimal or currency field.");
      if (field.lifecycle === "active" && changed.health && !isMarkableAsHealth(field))
        invalid("This field cannot be marked as health data.", "healthUnsupported");
      if (field.lifecycle === "active" && changed.defaultValue != null && settled != null)
        assertDefault(field);
    });
    if (field.lifecycle === "active") {
      // Strip baseline policy from the effective serializable field definition.
      const {
        id,
        apiName,
        label,
        dataType,
        required,
        readOnly,
        unique: isUnique,
        massUpdate,
        views,
        lifecycle,
        maxLength,
        picklist,
        globalSet,
        historyTracking,
        encrypted,
        alphabetical,
        lookup,
        acceptsJsonArray,
        decimalPlaces,
        percent,
        defaultValue,
        tooltip,
        health,
        autoNumber,
        radio,
        formula,
        rollup,
        relatedLabel,
        subform,
        upload,
      } = field;
      fields.push({
        id,
        apiName,
        label,
        dataType,
        required,
        readOnly: isAddress(field) || readOnly,
        unique: isUnique,
        massUpdate,
        views,
        lifecycle,
        ...(maxLength !== undefined ? { maxLength } : {}),
        ...(picklist !== undefined ? { picklist } : {}),
        ...(globalSet ? { globalSet } : {}),
        ...(historyTracking ? { historyTracking } : {}),
        ...(encrypted ? { encrypted } : {}),
        ...(alphabetical ? { alphabetical } : {}),
        ...(lookup ? { lookup } : {}),
        ...(acceptsJsonArray !== undefined ? { acceptsJsonArray } : {}),
        ...(decimalPlaces !== undefined ? { decimalPlaces } : {}),
        ...(percent ? { percent } : {}),
        ...(defaultValue != null ? { defaultValue } : {}),
        ...(tooltip ? { tooltip } : {}),
        ...(health ? { health } : {}),
        ...(autoNumber ? { autoNumber } : {}),
        ...(radio ? { radio } : {}),
        ...(formula ? { formula } : {}),
        ...(rollup ? { rollup } : {}),
        ...(relatedLabel ? { relatedLabel } : {}),
        ...(subform ? { subform } : {}),
        ...(upload ? { upload } : {}),
        ...(baselineById.get(id)?.productLines ? { productLines: true as const } : {}),
      });
      fields.push(...addressPartsOf(field).map((part) => withSetValues(part, sets)));
    }
  }
  assertFormulas(fields, knownFields, baseline.apiName);
  assertMultiLookups(fields, baseline.apiName);
  assertSubforms(fields, baseline.apiName);
  assertFileFields(fields);
  const active = new Map(fields.map((field) => [field.id, field]));
  const layouts = overlay.layouts ?? baseline.layouts;
  unique(
    layouts.map((layout) => layout.id),
    "layout identity",
  );
  if (layouts.length !== 1 || !layouts[0]?.isDefault)
    invalid("One default layout is required until layout assignment is defined.");
  for (const layout of layouts) {
    unique(
      layout.sections.map((section) => section.id),
      "section identity",
    );
    const placed = layout.sections.flatMap((section) => section.columns.flat());
    unique(placed, "field placement");
    for (const section of layout.sections) {
      unique(section.fields, "section field");
      for (const id of section.fields)
        if (!active.has(id) || active.get(id)?.addressPart)
          throw refusalAt(
            id,
            "customization",
            "Section references an inactive, unknown or composite member field.",
            "invalidChange",
          );
      if (section.columns.flat().some((id) => !section.fields.includes(id)))
        invalid("Column field is not a section member.");
      if (
        !baseline.supportedColumnCounts.includes(section.columnCount) ||
        section.columns.length !== section.columnCount
      ) {
        invalid("Unsupported or inconsistent layout column count.");
      }
    }
    for (const id of placed)
      if (!active.has(id)) invalid("Layout references an inactive or unknown field.");
    for (const field of fields) {
      if (!field.required || field.addressPart || baselineById.get(field.id)?.serverValue) continue;
      const writable = isAddress(field) ? !byId.get(field.id)?.readOnly : !field.readOnly;
      if (
        !writable ||
        !field.views.create ||
        (!field.views.edit && baselineById.get(field.id)?.views.edit !== false) ||
        !placed.includes(field.id)
      ) {
        atField(field.id, () =>
          invalid("Required field is unreachable without a server value.", "requiredUnplaced"),
        );
      }
    }
  }
  const views = overlay.views ?? baseline.views;
  unique(
    views.map((view) => view.id),
    "view identity",
  );
  if (views.filter((view) => view.isDefault).length > 1) invalid("Multiple default views.");
  for (const original of baseline.views.filter((view) => view.systemDefined)) {
    const next = views.find((view) => view.id === original.id);
    if (!isDeepStrictEqual(next, original)) invalid("System view is protected.");
  }
  for (const view of views) {
    if (
      view.systemDefined &&
      !baseline.views.some((original) => original.id === view.id && original.systemDefined)
    ) {
      invalid("Cannot create a system-defined view through an overlay.");
    }
    unique(view.columns, "view column");
    viewWithApiNames({ fields, externalCriteriaFields: baseline.externalCriteriaFields }, view);
  }
  assertValidationRules(overlay.validationRules, active, knownFields);
  assertLayoutRules(overlay.layoutRules, active, knownFields, layouts[0]);
  const fieldDependencies = resolvedDependencies(
    overlay.fieldDependencies,
    active,
    knownFields,
    baseline.apiName,
  );
  assertPipelines(overlay.pipelines, active);
  const capabilities = Object.fromEntries(
    Object.entries(baseline.capabilities).map(([key, enabled]) => [
      key,
      enabled && baseline.engineCapabilities[key] === true,
    ]),
  );
  const pluralLabel = overlay.moduleProperties?.pluralLabel ?? baseline.pluralLabel;
  return immutable({
    inheritsBaselineLayouts: overlay.layouts === undefined,
    arrangesLayout: isArranged(baseline.layouts[0], layouts[0], fields),
    apiName: baseline.apiName,
    singularLabel: overlay.moduleProperties?.singularLabel ?? baseline.singularLabel,
    pluralLabel,
    baselineVersion: baseline.version,
    revision: overlay.revision,
    fields,
    layouts,
    // The views of the shared template carry the name this organization gave its module.
    views: isMadeModule(baseline.apiName)
      ? views.map((view) =>
          view.systemDefined
            ? { ...view, name: withPlural(view.name, baseline.apiName, pluralLabel) }
            : view,
        )
      : views,
    externalCriteriaFields: baseline.externalCriteriaFields,
    ...(overlay.conversionMapping ? { conversionMapping: overlay.conversionMapping } : {}),
    ...(overlay.relatedListColumns ? { relatedListColumns: overlay.relatedListColumns } : {}),
    ...(overlay.relatedListSorts ? { relatedListSorts: overlay.relatedListSorts } : {}),
    ...(overlay.businessCard
      ? {
          businessCard: {
            ...overlay.businessCard,
            fields: overlay.businessCard.fields.filter((field) => active.has(field)),
          },
        }
      : {}),
    validationRules: overlay.validationRules ?? [],
    layoutRules: overlay.layoutRules ?? [],
    fieldDependencies,
    pipelines: overlay.pipelines ?? [],
    capabilities,
  });
}
