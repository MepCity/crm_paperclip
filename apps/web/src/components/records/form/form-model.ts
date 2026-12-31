import { enteredField } from "@crm/core/masking/model";
import type {
  FieldDefinition,
  FieldValue,
  ModuleMetadata,
  RecordData,
  RecordInput,
} from "@crm/core/records";
import {
  addressPartName,
  addressPartNames,
  fieldDefaultValue,
  isAddress,
  isBlankRow,
  isSubform,
  isSystemGiven,
  type SubformRow,
  subformColumns,
  subformRows,
} from "@crm/core/records";
import type { ComponentType } from "react";
import type { MessageKey } from "@/i18n/catalogs";

export type FormMode = "create" | "edit";
export interface FormSectionModel {
  id?: string;
  label: string;
  columns: FieldDefinition[][];
}

/**
 * Placement comes from columns, never from field dictionary or sequence order. A layout that the
 * organization arranged stands as it is.
 */
export function buildFormModel(
  metadata: ModuleMetadata,
  mode: FormMode,
  rules?: Pick<FormRules, "viewOverrides" | "layoutColumns">,
  readOnlyFields?: readonly string[],
): FormSectionModel[] {
  const fields = new Map(metadata.fields.map((field) => [field.apiName, field]));
  const placedFields = (name: string) =>
    fields.get(name)?.dataType === "address" ? [name, ...addressPartNames(name)] : [name];
  const ownColumns = metadata.layoutArranged ? undefined : rules?.layoutColumns;
  return metadata.layout.map((section) => ({
    ...(section.id ? { id: section.id } : {}),
    label: section.label,
    columns: (ownColumns?.(section) ?? section.columns).map((column) =>
      column.flatMap(placedFields).flatMap((name) => {
        const field = fields.get(name);
        if (!field) return [];
        const isReadOnlyEdit = mode === "edit" && Boolean(readOnlyFields?.includes(name));
        if (fieldInView(field, mode, rules) || isReadOnlyEdit) {
          return [isReadOnlyEdit ? { ...field, readOnly: true } : field];
        }
        return [];
      }),
    ),
  }));
}

/** A field is in a form mode when its export view says so, unless a rule overrides that view. */
export function fieldInView(
  field: FieldDefinition,
  mode: FormMode,
  rules?: Pick<FormRules, "viewOverrides">,
): boolean {
  // Numbers the system gives or works out are not asked for.
  if (isSystemGiven(field)) return false;
  return rules?.viewOverrides?.[field.apiName]?.[mode] ?? field.views[mode];
}

/** The order a form comes with; the layout of an organization that arranged it stands instead. */
export function applySectionColumnOverrides(
  sections: readonly FormSectionModel[],
  overrides: Readonly<Record<string, readonly (readonly string[])[]>> | undefined,
  metadata: ModuleMetadata,
  mode: FormMode,
  rules?: Pick<FormRules, "viewOverrides">,
  readOnlyFields?: readonly string[],
): FormSectionModel[] {
  if (!overrides || metadata.layoutArranged) return [...sections];
  const fields = new Map(metadata.fields.map((field) => [field.apiName, field]));
  return sections.map((section) => {
    const override = overrides[section.label];
    if (!override) return section;
    const activePlacement = new Set(section.columns.flat().map((field) => field.apiName));
    const placed = new Set(override.flat());
    const additions = section.columns.map((column) =>
      column.filter((field) => !placed.has(field.apiName)),
    );
    return {
      ...section,
      columns: Array.from(
        { length: Math.max(override.length, section.columns.length) },
        (_, index) =>
          (override[index] ?? [])
            .flatMap((name) => {
              const field = fields.get(name);
              if (!field || !activePlacement.has(name)) return [];
              const isReadOnlyEdit = mode === "edit" && Boolean(readOnlyFields?.includes(name));
              if (fieldInView(field, mode, rules) || isReadOnlyEdit) {
                return [isReadOnlyEdit ? { ...field, readOnly: true } : field];
              }
              return [];
            })
            .concat(additions[index] ?? []),
      ),
    };
  });
}

export function textValue(value: FieldValue | undefined): string {
  return typeof value === "string" ? value : "";
}

/** What a computed default needs to know about "now". */
export interface FormDefaultsContext {
  /** The zone the user works in; "today" and whole hours are read there. */
  timeZone: string;
  now?: Date;
  t?: (key: MessageKey) => string;
}

export function numberValue(value: FieldValue | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A numeric input's value: a number, or the typed text while it is not a valid number. */
export function numberEntry(value: FieldValue | undefined): number | string | null {
  return typeof value === "string" && value !== "" ? value : numberValue(value);
}

const LISTS: ReadonlySet<string> = new Set([
  "multiselectpicklist",
  "multiselectlookup",
  "imageupload",
  "fileupload",
]);

/** The rows somebody filled in, with nothing but what can be entered. */
function enteredRows(field: FieldDefinition, value: FieldValue): FieldValue {
  const columns = subformColumns(field).filter((column) => !column.readOnly);
  const rows = subformRows(value).flatMap((row) => {
    const cells = Object.fromEntries(
      columns.flatMap(({ apiName, ...column }) => {
        const cell = normalizeFormValue({ apiName, ...column }, row[apiName] as FieldValue);
        return cell === null ? [] : [[apiName, cell]];
      }),
    ) as SubformRow;
    return isBlankRow(cells) ? [] : [{ ...(row.id ? { id: row.id } : {}), ...cells }];
  });
  return rows.length ? (rows as FieldValue) : null;
}

export function normalizeFormValue(
  shown: FieldDefinition,
  value: FieldValue | undefined,
): FieldValue {
  const field = enteredField(shown);
  if (value === undefined || value === "" || (field.dataType === "picklist" && value === "-None-"))
    return null;
  if (isSubform(field)) return enteredRows(field, value);
  if (LISTS.has(field.dataType) && Array.isArray(value) && value.length === 0) {
    return null;
  }
  // A `bigint` value is digit text from the service to the payload: a JavaScript number would round
  // a long integer away. A blank entry clears the field, and text is trimmed so retyping the same
  // digits is not read as a change. Anything that is not text is left untouched for `form-validation`
  // to report, so a stored value is never dropped here.
  if (field.dataType === "bigint") {
    if (typeof value !== "string") return value;
    const digits = value.trim();
    return digits === "" ? null : digits;
  }
  if (field.dataType === "lookup" && typeof value === "object" && value !== null) {
    if (!("id" in value) || typeof value.id !== "string" || value.id.trim() === "") {
      return null;
    }
  }
  return value;
}

/** A visible read-only field remains in the form, but never enters a write. */
export function initialFormValues(
  fields: readonly FieldDefinition[],
  values: RecordInput = {},
): Record<string, FieldValue> {
  return Object.fromEntries(
    fields.map((field) => [field.apiName, normalizeFormValue(field, values[field.apiName])]),
  );
}

/** What a new record starts with where its fields carry a default value. */
export function defaultFormValues(
  fields: readonly FieldDefinition[],
  timeZone: string,
): RecordInput {
  const now = new Date();
  return Object.fromEntries(
    fields
      .filter((field) => field.defaultValue !== undefined && !field.readOnly)
      .map((field) => [field.apiName, fieldDefaultValue(field, now, timeZone)]),
  );
}

/** The values without choices that their list no longer offers. */
export function offeredValues(
  fields: readonly FieldDefinition[],
  values: RecordInput = {},
): RecordInput {
  const lists = new Map(
    fields.flatMap(({ apiName, dataType, picklist }) =>
      dataType === "picklist" && picklist ? [[apiName, picklist] as const] : [],
    ),
  );
  return Object.fromEntries(
    Object.entries(values).filter(
      ([name, value]) =>
        lists.get(name)?.some((option) => option.storedValue === value) ?? !lists.has(name),
    ),
  );
}

function sameValue(left: FieldValue, right: FieldValue): boolean {
  if (left === right) return true;
  // ALARM / RRULE carry opaque plain objects, compared by content.
  if (
    typeof left === "object" &&
    left !== null &&
    typeof right === "object" &&
    right !== null &&
    !("module" in left) &&
    !("module" in right)
  )
    return JSON.stringify(left) === JSON.stringify(right);
  return (
    typeof left === "object" &&
    left !== null &&
    typeof right === "object" &&
    right !== null &&
    "module" in left &&
    "module" in right &&
    left.module === right.module &&
    left.id === right.id
  );
}

export function formValuesEqual(
  fields: readonly FieldDefinition[],
  left: RecordInput,
  right: RecordInput,
): boolean {
  return fields.every((field) =>
    sameValue(
      normalizeFormValue(field, left[field.apiName]),
      normalizeFormValue(field, right[field.apiName]),
    ),
  );
}

export function formPayload(
  fields: readonly FieldDefinition[],
  values: RecordInput,
  baseline?: RecordInput,
): RecordInput {
  return Object.fromEntries(
    fields.flatMap((field) => {
      if (field.readOnly || field.dataType === "profileimage") return [];
      const next = normalizeFormValue(field, values[field.apiName]);
      if (baseline && sameValue(next, normalizeFormValue(field, baseline[field.apiName])))
        return [];
      return [[field.apiName, next]];
    }),
  );
}

export interface AddressFormRule {
  field: string;
  latitude: string;
  longitude: string;
  coordinates?: string;
  country: string;
  state: string;
  /** Writable sub-fields in render/copy/clear order when metadata names are not suffix-derived. */
  subfields?: readonly string[];
}

export interface NumberLimits {
  min?: number;
  max?: number;
}

/** Picker shape for one lookup field, when it differs from the target module's own configuration. */
export interface LookupPickerRule {
  chrome?: "interim" | "observed";
  searchLabel?: string;
}

/** A picklist write refills a numeric field with the selected option's `stage.probability`. */
export interface StageProbabilityRule {
  stage: string;
  probability: string;
}

/**
 * A field that stays out of the form until the loaded record's stage option carries one of the
 * listed `stage.category` values.
 */
export interface StageConditionalField {
  field: string;
  stage: string;
  categories: readonly string[];
}

/** What a rule set shows or requires for the values typed so far. */
export interface FormDynamicState {
  /** Fields not painted, validated or written while the current values hold. */
  hidden?: readonly string[];
  hiddenSections?: readonly string[];
  /** Fields whose requirement differs from the export (`true` required, `false` optional). */
  required?: Readonly<Record<string, boolean>>;
}

/** What a module's own entry for a field gets instead of the usual `FieldInput`. */
export interface FormInputProps {
  id: string;
  field: FieldDefinition;
  value: FieldValue;
  /** Everything entered so far. */
  values: Readonly<Record<string, FieldValue | undefined>>;
  onChange: (value: FieldValue) => void;
  errorMessage?: string;
  disabled?: boolean;
}

export interface FormRules {
  /** Fields a module enters in its own way. */
  inputs?: Readonly<Record<string, ComponentType<FormInputProps>>>;
  /** Observed free-text suggestion catalogs, scoped by the module form. */
  textSuggestions?: Readonly<Record<string, readonly string[]>>;
  owner: string;
  /**
   * Picking a record in this lookup fills other fields from the picked record. Only fields that
   * are still empty are filled, so nothing the user typed is overwritten.
   */
  lookupFills?: Readonly<
    Record<string, (picked: RecordData) => Readonly<Record<string, FieldValue | undefined>>>
  >;
  /**
   * Lookups of `lookupFills` whose pick also replaces filled fields: an offered `null` clears the
   * field, `undefined` leaves it. A form that opens with the lookup named still fills only empties.
   */
  replacingFills?: readonly string[];
  /**
   * Replaces Save and New: saves, then opens a create form of `module` prefilled with `params`.
   * Provisional (the reference action was never invoked).
   */
  followUp?: {
    label: string;
    module: string;
    params: (values: Readonly<Record<string, FieldValue | undefined>>) => Record<string, string>;
  };
  /** Per-mode view overrides for fields whose export view disagrees with the reference form. */
  viewOverrides?: Readonly<Record<string, Partial<Record<FormMode, boolean>>>>;
  /** Row label shown instead of the export label (also used in validation messages). */
  labelOverrides?: Readonly<Record<string, string>>;
  /** Duration text fields (`MM:SS`) entered as a minutes box and a seconds box. */
  durationFields?: readonly string[];
  /** Visibility and requirement that follow the values typed so far. */
  dynamic?: (values: Readonly<Record<string, FieldValue | undefined>>) => FormDynamicState;
  prefix?: { field: string; prefix: string };
  address?: AddressFormRule;
  addresses?: readonly AddressFormRule[];
  country?: { field: string; state: string };
  countries?: readonly { field: string; state: string }[];
  currency?: string;
  currencies?: readonly string[];
  currencyHelp?: Readonly<
    Record<string, { textKey: MessageKey; expression: string; result: string }>
  >;
  textPrefixes?: Readonly<Record<string, string>>;
  omitted?: readonly string[];
  /** Fields the service hides in edit that the reference edit form still draws (read-only ones). */
  editShownFields?: readonly string[];
  omittedSections?: readonly string[];
  labelLines?: Readonly<Record<string, readonly string[]>>;
  /** Picklists whose reference panel paints a search field above the options (AF-13.1). */
  searchablePicklists?: readonly string[];
  stageProbability?: StageProbabilityRule;
  numberLimits?: Readonly<Record<string, NumberLimits>>;
  stageConditionalFields?: readonly StageConditionalField[];
  /** The end of each pair may not be earlier than its start (Meetings: From and To). */
  ranges?: readonly { start: string; end: string }[];
  /** A checked flag switches the listed date-time fields to a day-only entry. */
  allDay?: { flag: string; fields: readonly string[] };
  /** Record modules a participants field can pick from. */
  participantModules?: Readonly<Record<string, readonly string[]>>;
  /** Fields drawn in place but inert until the named module ships. */
  laterModuleFields?: Readonly<Record<string, import("@/components/ui/later-module").ModuleKey>>;

  layoutColumns?: (section: ModuleMetadata["layout"][number]) => readonly (readonly string[])[];
  fieldLabelKeys?: Readonly<Record<string, MessageKey>>;
  sectionLabelKeys?: Readonly<Record<string, MessageKey>>;

  lookupPickers?: Readonly<Record<string, LookupPickerRule>>;
  /** Activity lookups whose module selector replaces the static row label. */
  lookupLabelFields?: readonly string[];
  /** Lookup fields where the polymorphic in-input module prefix selector is suppressed. */
  suppressLookupPrefix?: readonly string[];
  /** Subdued off-state appearance; selection and editability are unchanged. */
  subduedToggles?: readonly string[];
  /** Fields rendered read-only in the form even in edit mode when metadata marks edit: false. */
  readOnlyFields?: readonly string[];
  /** Field column order overrides when service layout columns do not match the reference form. */
  fallbackColumns?: Readonly<Record<string, readonly (readonly string[])[]>>;
  /** Initial field to focus when opening create form (defaults to owner). */
  initialFocus?: string | false;
  initialTimes?: Readonly<Record<string, (timeZone: string) => string>>;
  defaultValues?:
    | Readonly<Record<string, FieldValue>>
    | ((
        metadata: ModuleMetadata | undefined,
        context: FormDefaultsContext,
      ) => Readonly<Record<string, FieldValue>>);
}

function stageCategoryMatches(
  rule: StageConditionalField,
  metadata: ModuleMetadata,
  record: RecordData | undefined,
): boolean {
  const value = record?.fields[rule.stage];
  if (typeof value !== "string") return false;
  const option = metadata.fields
    .find((field) => field.apiName === rule.stage)
    ?.picklist?.find((item) => item.storedValue === value);
  return Boolean(option?.stage?.category && rule.categories.includes(option.stage.category));
}

/**
 * Resolves the rules for one loaded form. A stage-conditional field stays omitted outside edit —
 * a create form has no record stage to read — and stays omitted in edit unless its stage option
 * carries one of the listed categories.
 */
export function resolveFormRules(
  rules: FormRules,
  context: { mode: FormMode; metadata: ModuleMetadata; record?: RecordData },
): FormRules {
  const addresses = context.metadata.fields.filter(isAddress).map(({ apiName: field }) => ({
    field,
    country: addressPartName(field, "Country_Region"),
    state: addressPartName(field, "State_Province"),
    latitude: addressPartName(field, "Coordinates_Latitude"),
    longitude: addressPartName(field, "Coordinates_Longitude"),
    subfields: addressPartNames(field),
  }));
  if (addresses.length) rules = { ...rules, addresses: [...addressRulesList(rules), ...addresses] };
  const conditional = rules.stageConditionalFields;
  if (!conditional?.length) return rules;
  const omitted = [...(rules.omitted ?? [])];
  for (const rule of conditional) {
    if (stageCategoryMatches(rule, context.metadata, context.record)) continue;
    if (!omitted.includes(rule.field)) omitted.push(rule.field);
  }
  return { ...rules, omitted };
}

/** The probability a stage write drags into its paired field, or undefined when nothing applies. */
export function stageProbabilityWrite(
  rules: FormRules,
  metadata: ModuleMetadata,
  name: string,
  value: FieldValue,
): { field: string; value: number } | undefined {
  const rule = rules.stageProbability;
  if (!rule || rule.stage !== name || typeof value !== "string") return undefined;
  const option = metadata.fields
    .find((field) => field.apiName === rule.stage)
    ?.picklist?.find((item) => item.storedValue === value);
  const probability = option?.stage?.probability;
  return typeof probability === "number"
    ? { field: rule.probability, value: probability }
    : undefined;
}

export function formFields(
  metadata: ModuleMetadata,
  sections: readonly FormSectionModel[],
  mode: FormMode,
  rules: FormRules,
): FieldDefinition[] {
  const visibleSections = rules.omittedSections?.length
    ? sections.filter((section) => !rules.omittedSections?.includes(section.label))
    : sections;
  const names = new Set(
    visibleSections.flatMap((section) => section.columns.flat().map((f) => f.apiName)),
  );
  if (rules.prefix && names.has(rules.prefix.field)) names.add(rules.prefix.prefix);
  for (const address of addressRulesList(rules)) {
    if (names.has(address.field)) {
      names.add(address.latitude);
      names.add(address.longitude);
    }
  }
  return metadata.fields
    .filter(
      (field) =>
        names.has(field.apiName) &&
        (fieldInView(field, mode, rules) ||
          (mode === "edit" && rules.readOnlyFields?.includes(field.apiName))) &&
        !rules.omitted?.includes(field.apiName),
    )
    .map((field) =>
      mode === "edit" && rules.readOnlyFields?.includes(field.apiName)
        ? { ...field, readOnly: true }
        : field,
    );
}

export function addressRulesList(rules: FormRules): readonly AddressFormRule[] {
  if (rules.addresses?.length) return rules.addresses;
  if (rules.address) return [rules.address];
  return [];
}

/** Address labels describe the subfield, while its parent is the fieldset legend. */
export function addressLabel(field: FieldDefinition, parent: FieldDefinition): string {
  const prefix = `${parent.label} - `;
  return field.label.startsWith(prefix) ? field.label.slice(prefix.length) : field.label;
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MS = 3_600_000;

/**
 * Moving a range's start (From) to or past its end (To) moves the end along and keeps the
 * duration the range had, so the form never holds an end before its start. Returns the writes.
 */
export function shiftedRangeEnds(
  ranges: readonly { start: string; end: string }[] | undefined,
  name: string,
  value: FieldValue,
  values: Readonly<Record<string, FieldValue | undefined>>,
): Record<string, FieldValue> {
  const writes: Record<string, FieldValue> = {};
  for (const range of ranges ?? []) {
    if (range.start !== name || typeof value !== "string") continue;
    const end = values[range.end];
    const previous = values[range.start];
    if (typeof end !== "string") continue;
    const next = Date.parse(value);
    const last = Date.parse(end);
    if (!Number.isFinite(next) || !Number.isFinite(last) || next < last) continue;
    const before = typeof previous === "string" ? Date.parse(previous) : Number.NaN;
    const dayOnly = DAY_ONLY.test(end);
    const duration =
      Number.isFinite(before) && last > before ? last - before : dayOnly ? 0 : HOUR_MS;
    const moved = new Date(next + duration).toISOString();
    writes[range.end] = dayOnly ? moved.slice(0, 10) : moved;
  }
  return writes;
}
