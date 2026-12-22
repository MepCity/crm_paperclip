import { isDeepStrictEqual } from "node:util";
import { ValidationError } from "../errors";
import type { Criteria, FieldDataType, ListView } from "../records/contract";
import { NOW_DEFAULT, TODAY_DEFAULT } from "../records/field-defaults";
import { validateCriteria } from "../records/fixture/query";
import { validateInput } from "../records/fixture/validation";
import { baselineSchema, comparatorSchema, parse, snapshotSchema } from "./schema";
import type {
  CustomizationField,
  CustomizationSnapshot,
  EffectiveModuleDefinition,
  ModuleBaseline,
  SavedViewDefinition,
} from "./types";

/** Types an organization can add; percent is a decimal and a user field an owner lookup. */
export const ADDABLE_FIELD_TYPES = [
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "picklist",
  "multiselectpicklist",
  "integer",
  "currency",
  "double",
  "bigint",
  "boolean",
  "date",
  "datetime",
  "lookup",
  "ownerlookup",
  "autonumber",
] as const satisfies readonly FieldDataType[];
/** Fields whose values identify a record can be unique. */
const UNIQUE_TYPES: ReadonlySet<string> = new Set([
  "text",
  "email",
  "phone",
  "website",
  "integer",
  "bigint",
  "double",
  "currency",
]);
const DECIMAL_TYPES: ReadonlySet<string> = new Set(["currency", "double"]);
const DEFAULTLESS_TYPES: ReadonlySet<string> = new Set([
  "lookup",
  "ownerlookup",
  "autonumber",
  "subform",
  "profileimage",
]);

export function invalid(message: string): never {
  throw new ValidationError({ customization: [message] });
}
/** Reject a view and name the offending field so it is never silently dropped. */
export function invalidView(message: string, field: string): never {
  throw new ValidationError({ customization: [message], view_field: [field] });
}
export function unique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) invalid(`Duplicate ${label}.`);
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

function assertDefault(field: CustomizationField): void {
  if (DEFAULTLESS_TYPES.has(field.dataType)) invalid("This field type has no default value.");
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
    throw new ValidationError({ defaultValue: ["The default value does not fit the field."] });
  }
}

/** Pure resolution; no cache, clock, tenant state or input mutation. */
export function resolveEffectiveModule(
  baselineInput: ModuleBaseline,
  overlayInput?: CustomizationSnapshot,
): EffectiveModuleDefinition {
  const baseline = parse(baselineSchema, baselineInput);
  const overlay = parse(snapshotSchema, overlayInput ?? emptySnapshot(baseline));
  if (overlay.baselineVersion !== baseline.version) invalid("Baseline version mismatch.");
  for (const field of baseline.fields) {
    if (field.systemRequired && !field.required)
      invalid("System-required baseline field must be required.");
  }
  const allFields = [...baseline.fields, ...overlay.fields];
  unique(
    allFields.map((field) => field.id),
    "field identity",
  );
  unique([...allFields.map((field) => field.apiName), ...baseline.reservedApiNames], "API name");
  unique(baseline.externalCriteriaFields, "external criterion field");
  const reservedReferences = new Set([
    ...allFields.flatMap((field) => [field.id, field.apiName]),
    ...baseline.reservedApiNames,
  ]);
  for (const name of baseline.externalCriteriaFields)
    if (reservedReferences.has(name))
      invalid("External criterion field collides with a reserved name.");
  for (const field of overlay.fields) {
    if (
      !(ADDABLE_FIELD_TYPES as readonly string[]).includes(field.dataType) ||
      !baseline.customFieldTypes.includes(field.dataType)
    )
      invalid("Unsupported custom field type.");
    if ((field.dataType === "lookup") !== (field.lookup !== undefined) || field.lookup?.modules)
      invalid("A lookup field needs exactly one target module.");
    if ((field.dataType === "multiselectpicklist") !== (field.acceptsJsonArray === true))
      invalid("Only multi-select fields hold lists.");
    if (["picklist", "multiselectpicklist"].includes(field.dataType) && !field.picklist?.length)
      invalid("A pick list needs at least one option.");
    if ((field.dataType === "autonumber") !== (field.autoNumber !== undefined))
      invalid("An auto number field needs its format.");
    if (field.dataType === "autonumber" && (!field.readOnly || field.required))
      invalid("Auto numbers are given by the system.");
    if (field.percent && field.dataType !== "double") invalid("Percent applies to decimal fields.");
  }
  const byId = new Map(allFields.map((field) => [field.id, field]));
  const baselineById = new Map(baseline.fields.map((field) => [field.id, field]));
  for (const [fieldId, patch] of Object.entries(overlay.fieldPatches)) {
    const field = byId.get(fieldId);
    if (field?.lifecycle !== "active") invalid("Patch references an inactive or unknown field.");
    const original = baselineById.get(fieldId);
    for (const property of Object.keys(patch)) {
      if (original && !original.customizable.includes(property as keyof typeof patch)) {
        invalid("Field property is protected by the baseline.");
      }
    }
    if (original?.systemRequired && patch.required === false)
      invalid("Cannot relax a system-required field.");
    if (original?.readOnly && patch.readOnly === false)
      invalid("Cannot make a system-owned field writable.");
    if (original?.maxLength && patch.maxLength && patch.maxLength > original.maxLength) {
      invalid("Cannot relax a baseline length invariant.");
    }
    byId.set(fieldId, { ...field, ...patch });
  }
  const fields: CustomizationField[] = [];
  for (const field of byId.values()) {
    if (field.picklist) {
      if (field.dataType !== "picklist" && field.dataType !== "multiselectpicklist")
        invalid("Picklist constraint on an unsupported type.");
      unique(
        field.picklist.map((option) => option.storedValue),
        "picklist value",
      );
    }
    // Only what the organization changed: the baseline keeps its own exceptions.
    const changed = overlay.fieldPatches[field.id] ?? (baselineById.has(field.id) ? {} : field);
    if (field.lifecycle === "active" && changed.unique && !UNIQUE_TYPES.has(field.dataType))
      invalid("This field type cannot be unique.");
    if (changed.decimalPlaces !== undefined && !DECIMAL_TYPES.has(field.dataType))
      invalid("Decimal places need a decimal or currency field.");
    if (field.lifecycle === "active" && changed.defaultValue != null) assertDefault(field);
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
        lookup,
        acceptsJsonArray,
        decimalPlaces,
        percent,
        defaultValue,
        tooltip,
        autoNumber,
      } = field;
      fields.push({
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
        ...(maxLength !== undefined ? { maxLength } : {}),
        ...(picklist !== undefined ? { picklist } : {}),
        ...(lookup ? { lookup } : {}),
        ...(acceptsJsonArray !== undefined ? { acceptsJsonArray } : {}),
        ...(decimalPlaces !== undefined ? { decimalPlaces } : {}),
        ...(percent ? { percent } : {}),
        ...(defaultValue != null ? { defaultValue } : {}),
        ...(tooltip ? { tooltip } : {}),
        ...(autoNumber ? { autoNumber } : {}),
      });
    }
  }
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
        if (!active.has(id)) invalid("Section references an inactive or unknown field.");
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
      if (!field.required || baselineById.get(field.id)?.serverValue) continue;
      if (
        field.readOnly ||
        !field.views.create ||
        (!field.views.edit && baselineById.get(field.id)?.views.edit !== false) ||
        !placed.includes(field.id)
      ) {
        invalid("Required field is unreachable without a server value.");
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
  const capabilities = Object.fromEntries(
    Object.entries(baseline.capabilities).map(([key, enabled]) => [
      key,
      enabled && baseline.engineCapabilities[key] === true,
    ]),
  );
  return immutable({
    inheritsBaselineLayouts: overlay.layouts === undefined,
    apiName: baseline.apiName,
    singularLabel: overlay.moduleProperties?.singularLabel ?? baseline.singularLabel,
    pluralLabel: overlay.moduleProperties?.pluralLabel ?? baseline.pluralLabel,
    baselineVersion: baseline.version,
    revision: overlay.revision,
    fields,
    layouts,
    views,
    externalCriteriaFields: baseline.externalCriteriaFields,
    ...(overlay.conversionMapping ? { conversionMapping: overlay.conversionMapping } : {}),
    capabilities,
  });
}
