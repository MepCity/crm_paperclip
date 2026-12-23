import type { CustomizationField, FieldProperties } from "@crm/core/customization";
import { MAX_RADIO_OPTIONS, UNIQUE_TYPES } from "@crm/core/customization/field-types";
import type {
  FieldDataType,
  FieldDefinition,
  FieldValue,
  FormulaFormat,
  PicklistColor,
  PicklistOption,
  RadioFormat,
  RollupFormat,
  RollupFunction,
} from "@crm/core/records";
import {
  FORMULA_RETURN_TYPES,
  FormulaError,
  NOW_DEFAULT,
  orderedFormulas,
  rollupType,
  sameValue,
  TODAY_DEFAULT,
} from "@crm/core/records";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { normalizeFormValue } from "@/components/records/form/form-model";
import { validateRecordForm } from "@/components/records/form/form-validation";
import type { MessageKey } from "@/i18n/catalogs";
import { apiNameFromLabel } from "./fields-model";

/** What an administrator can choose to add; a percent is a decimal shown with its sign. */
export const FIELD_KINDS = [
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "integer",
  "bigint",
  "double",
  "currency",
  "percent",
  "date",
  "datetime",
  "boolean",
  "picklist",
  "multiselectpicklist",
  "radio",
  "lookup",
  "multiselectlookup",
  "ownerlookup",
  "autonumber",
  "formula",
  "rollup",
] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export type DraftOption = {
  key: string;
  label: string;
  color?: PicklistColor;
  /** An option that already exists keeps the value the records hold. */
  existing?: PicklistOption;
};

/** A module whose records name the records of this one. */
export type RelatedModule = {
  module: string;
  /** Its lookups to this module. */
  links: readonly string[];
  /** The fields a rollup can read. */
  fields: readonly CustomizationField[];
};

export type RollupDraft = {
  module: string;
  field: string;
  function: RollupFunction;
  aggregate: string;
  /** Null for conditions nested deeper than the editor shows, which come from the API. */
  criteria: CriteriaDraft | null;
};

export type FieldDraft = {
  /** The edited field; absent while adding one. */
  field?: CustomizationField;
  kind: FieldKind;
  label: string;
  section: string;
  required: boolean;
  readOnly: boolean;
  unique: boolean;
  quickCreate: boolean;
  maxLength: string;
  decimals: string;
  tooltip: string;
  options: DraftOption[];
  target: string;
  /** Title of the list on the pages of the linked records. */
  relatedLabel: string;
  prefix: string;
  start: string;
  suffix: string;
  /** Gives the existing records numbers in this format too. */
  renumber: boolean;
  returnType: (typeof FORMULA_RETURN_TYPES)[number];
  expression: string;
  blank: FormulaFormat["blank"];
  autoRefresh: boolean;
  rollup: RollupDraft;
  /** What the chosen function gives; null until a field to sum up is chosen. */
  rollupType: FieldDataType | null;
  radioStyle: RadioFormat["style"];
  radioShow: RadioFormat["show"];
  onCreation: boolean;
  defaultValue: FieldValue;
};

const LENGTHS: Partial<Record<FieldKind, number>> = { text: 255, textarea: 32000 };
const DECIMALS: Partial<Record<FieldKind, number>> = {
  ...{ double: 2, currency: 2, percent: 2 },
  // Asked for with the return type.
  formula: 2,
  rollup: 2,
};
const CHOICES: ReadonlySet<FieldKind> = new Set(["picklist", "multiselectpicklist", "radio"]);
const LINKS: ReadonlySet<FieldKind> = new Set(["lookup", "multiselectlookup", "ownerlookup"]);
/** Their value is a list. */
const LISTS: ReadonlySet<FieldKind> = new Set(["multiselectpicklist", "multiselectlookup"]);

let optionKeys = 0;
export const newOption = (label = "", existing?: PicklistOption): DraftOption => ({
  key: `option-${++optionKeys}`,
  label,
  ...(existing ? { existing } : {}),
  ...(existing?.color ? { color: existing.color } : {}),
});

export function kindOf(
  field: Pick<FieldDefinition, "dataType" | "percent" | "radio" | "formula" | "rollup">,
): FieldKind {
  if (field.formula) return "formula";
  if (field.rollup) return "rollup";
  if (field.percent) return "percent";
  return field.radio ? "radio" : (field.dataType as FieldKind);
}

/** The settings each kind of field has; the dialog shows these and nothing else. */
export function settingsOf(kind: FieldKind, field?: CustomizationField) {
  const given = kind === "autonumber" || kind === "formula" || kind === "rollup";
  const stage = Boolean(field?.picklist?.some((option) => option.stage));
  const system = Boolean(field?.id.startsWith("field:"));
  return {
    required: !given,
    readOnly: !given,
    unique: (UNIQUE_TYPES as ReadonlySet<string>).has(kind) || kind === "percent",
    maxLength: LENGTHS[kind],
    decimals: DECIMALS[kind] !== undefined && kind !== "formula" && kind !== "rollup" && !system,
    options: CHOICES.has(kind) && !stage,
    radio: kind === "radio",
    stageOptions: stage,
    target: kind === "lookup" || kind === "multiselectlookup",
    relatedLabel: kind === "multiselectlookup",
    autoNumber: kind === "autonumber",
    formula: kind === "formula",
    rollup: kind === "rollup",
    quickCreate: !given,
    defaultValue: !given && !stage && !LINKS.has(kind),
    onCreation: kind === "date" || kind === "datetime",
  };
}

export function newDraft(section: string, target: string): FieldDraft {
  return {
    kind: "text",
    label: "",
    section,
    required: false,
    readOnly: false,
    unique: false,
    quickCreate: false,
    maxLength: "255",
    decimals: "2",
    tooltip: "",
    options: [newOption(), newOption()],
    target,
    relatedLabel: "",
    prefix: "",
    start: "1",
    suffix: "",
    renumber: false,
    returnType: "double",
    expression: "",
    blank: "empty",
    autoRefresh: false,
    rollup: { module: "", field: "", function: "count", aggregate: "", criteria: EMPTY_CRITERIA },
    rollupType: "integer",
    radioStyle: "radio",
    radioShow: "all",
    onCreation: false,
    defaultValue: null,
  };
}

/** Another type starts with its own length and without the default value of the previous one. */
export function withKind(draft: FieldDraft, kind: FieldKind): FieldDraft {
  return {
    ...draft,
    kind,
    maxLength: String(LENGTHS[kind] ?? ""),
    decimals: String(DECIMALS[kind] ?? ""),
    unique: draft.unique && settingsOf(kind).unique,
    required: draft.required && settingsOf(kind).required,
    onCreation: false,
    defaultValue: null,
  };
}

export function draftOf(field: CustomizationField, section: string, timeZone = "UTC"): FieldDraft {
  const value = field.defaultValue ?? null;
  const onCreation = value === TODAY_DEFAULT || value === NOW_DEFAULT;
  return {
    field,
    kind: kindOf(field),
    label: field.label,
    section,
    required: field.required,
    readOnly: field.readOnly,
    unique: field.unique,
    quickCreate: field.views.quickCreate,
    maxLength: field.maxLength === undefined ? "" : String(field.maxLength),
    decimals: field.decimalPlaces === undefined ? "" : String(field.decimalPlaces),
    tooltip: field.tooltip ?? "",
    options: (field.picklist ?? []).map((option) => newOption(option.displayValue, option)),
    target: field.lookup?.module ?? "",
    relatedLabel: field.relatedLabel ?? "",
    prefix: field.autoNumber?.prefix ?? "",
    start: String(field.autoNumber?.start ?? 1),
    suffix: field.autoNumber?.suffix ?? "",
    renumber: false,
    returnType:
      FORMULA_RETURN_TYPES.find((type) => type === field.dataType) ?? FORMULA_RETURN_TYPES[0],
    expression: field.formula?.expression ?? "",
    blank: field.formula?.blank ?? "empty",
    autoRefresh: field.formula?.autoRefresh === true,
    rollup: {
      module: field.rollup?.module ?? "",
      field: field.rollup?.field ?? "",
      function: field.rollup?.function ?? "count",
      aggregate: field.rollup?.aggregate ?? "",
      criteria: draftFromCriteria(field.rollup?.criteria ?? null, timeZone),
    },
    rollupType: field.rollup ? field.dataType : null,
    radioStyle: field.radio?.style ?? "radio",
    radioShow: field.radio?.show ?? "all",
    onCreation,
    defaultValue: onCreation ? null : (value as FieldValue),
  };
}

function picklistOf(draft: FieldDraft): PicklistOption[] {
  return draft.options.map(({ label, color, existing }) => {
    const name = label.trim();
    const { color: _, ...kept } = existing ?? { storedValue: name };
    return { ...kept, displayValue: name, ...(color ? { color } : {}) };
  });
}

const DATA_TYPE = ({ kind, returnType, rollupType }: FieldDraft): FieldDataType => {
  if (kind === "formula") return returnType;
  if (kind === "rollup") return rollupType ?? "integer";
  return kind === "percent" ? "double" : kind === "radio" ? "picklist" : kind;
};

/** The field whose input edits the default value: the drafted type without its obligations. */
export function defaultValueField(draft: FieldDraft, label: string): FieldDefinition {
  const settings = settingsOf(draft.kind, draft.field);
  return {
    apiName: "Default_Value",
    label,
    dataType: DATA_TYPE(draft),
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: { view: true, create: true, edit: true, quickCreate: false },
    ...(draft.kind === "percent" ? { percent: true as const } : {}),
    ...(settings.options ? { picklist: picklistOf(draft).filter((o) => o.displayValue) } : {}),
    ...(draft.kind === "multiselectpicklist" ? { acceptsJsonArray: true } : {}),
    ...(settings.maxLength && whole(draft.maxLength) ? { maxLength: Number(draft.maxLength) } : {}),
    ...(settings.decimals && whole(draft.decimals)
      ? { decimalPlaces: Number(draft.decimals) }
      : {}),
  };
}

const whole = (text: string) => /^\d{1,9}$/.test(text.trim());

export type DraftError = { key: MessageKey; values?: Record<string, string | number> };

/** Whether results of a calculated field have decimals to choose. */
export const resultDecimals = (draft: FieldDraft) =>
  ["double", "currency"].includes(DATA_TYPE(draft));

/** The draft with another choice for its rollup, without what no longer fits it. */
export function withRollup(
  draft: FieldDraft,
  change: Partial<RollupDraft>,
  related: readonly RelatedModule[],
): Partial<FieldDraft> {
  const next = { ...draft.rollup, ...change };
  const typeOf = () => {
    const aggregate = related
      .find(({ module }) => module === next.module)
      ?.fields.find((field) => field.apiName === next.aggregate);
    return rollupType(next.function, aggregate);
  };
  if (next.module !== draft.rollup.module) next.criteria = EMPTY_CRITERIA;
  if (next.module !== draft.rollup.module || !typeOf()) next.aggregate = "";
  return { rollup: next, rollupType: typeOf() };
}

const rollupFormat = ({ rollup, field }: FieldDraft): RollupFormat => {
  const criteria = rollup.criteria ? criteriaFromDraft(rollup.criteria) : field?.rollup?.criteria;
  return {
    module: rollup.module,
    field: rollup.field,
    function: rollup.function,
    ...(rollup.aggregate ? { aggregate: rollup.aggregate } : {}),
    ...(criteria ? { criteria } : {}),
  };
};

function rollupError(
  { rollup, rollupType: type }: FieldDraft,
  related: readonly RelatedModule[],
): DraftError | null {
  if (!rollup.module || !rollup.field) return { key: "settings.fieldEditor.errors.rollupModule" };
  if (!type) return { key: "settings.fieldEditor.errors.rollupField" };
  const fields = related.find(({ module }) => module === rollup.module)?.fields ?? [];
  return rollup.criteria && !isDraftComplete(rollup.criteria, fields)
    ? { key: "settings.fieldEditor.errors.rollupCriteria" }
    : null;
}

const formulaFormat = (draft: FieldDraft): FormulaFormat => ({
  expression: draft.expression,
  blank: draft.blank,
  ...(draft.autoRefresh ? { autoRefresh: true as const } : {}),
});

/** What is wrong with the drafted formula, read the way the server reads it. */
export function formulaError(
  draft: FieldDraft,
  fields: readonly CustomizationField[],
  module: string,
): DraftError | null {
  const apiName = draft.field?.apiName ?? "";
  const edited = {
    ...defaultValueField(draft, draft.label),
    apiName,
    formula: formulaFormat(draft),
  };
  try {
    orderedFormulas(
      [...fields.filter((field) => field.id !== draft.field?.id), edited],
      module,
      (field, error) => {
        // A stored formula that this one breaks is part of the same circle.
        if (field === edited || error.key === "formulaCycle") throw error;
      },
    );
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return { key: `serverErrors.messages.${error.key}` as MessageKey, values: { ...error.values } };
  }
  return null;
}

/** The first thing that keeps the draft from being saved. */
export function draftError(
  draft: FieldDraft,
  others: readonly CustomizationField[],
  module = "",
  related: readonly RelatedModule[] = [],
): DraftError | null {
  const settings = settingsOf(draft.kind, draft.field);
  const label = draft.label.trim();
  const fold = (text: string) => text.trim().toLocaleLowerCase("tr");
  if (!label) return { key: "settings.fieldEditor.errors.label" };
  if (
    label !== draft.field?.label &&
    others.some((field) => field.id !== draft.field?.id && fold(field.label) === fold(label))
  )
    return { key: "settings.fieldEditor.errors.labelExists" };
  // A field that came without a length keeps having none.
  if (
    settings.maxLength &&
    (draft.maxLength || draft.field?.maxLength !== undefined || !draft.field)
  ) {
    const length = whole(draft.maxLength) ? Number(draft.maxLength) : 0;
    if (length < 1 || length > settings.maxLength)
      return {
        key: "settings.fieldEditor.errors.length",
        values: { max: settings.maxLength },
      };
  }
  if (
    (settings.decimals || settings.formula || settings.rollup) &&
    draft.decimals &&
    !/^\d$/.test(draft.decimals.trim())
  )
    return { key: "settings.fieldEditor.errors.decimals" };
  if (settings.options) {
    if (!draft.options.length) return { key: "settings.fieldEditor.errors.options" };
    if (draft.options.some((option) => !option.label.trim()))
      return { key: "settings.fieldEditor.errors.optionEmpty" };
    const names = draft.options.map((option) => fold(option.label));
    const stored = picklistOf(draft).map((option) => option.storedValue);
    if (new Set(names).size !== names.length || new Set(stored).size !== stored.length)
      return { key: "settings.fieldEditor.errors.optionExists" };
  }
  if (settings.relatedLabel && !draft.relatedLabel.trim())
    return { key: "settings.fieldEditor.errors.relatedLabel" };
  if (settings.radio && draft.options.length > MAX_RADIO_OPTIONS)
    return { key: "settings.fieldEditor.errors.radioLimit", values: { max: MAX_RADIO_OPTIONS } };
  if (settings.formula) return formulaError(draft, others, module);
  if (settings.rollup) return rollupError(draft, related);
  if (settings.autoNumber && !whole(draft.start))
    return { key: "settings.fieldEditor.errors.start" };
  if (settings.defaultValue && !draft.onCreation) {
    const field = defaultValueField(draft, label);
    if (
      validateRecordForm([field], { [field.apiName]: draft.defaultValue }, () => label)[
        field.apiName
      ]
    )
      return { key: "settings.fieldEditor.errors.defaultValue" };
  }
  return null;
}

function defaultOf(draft: FieldDraft): FieldProperties["defaultValue"] {
  if (draft.onCreation) return draft.kind === "date" ? TODAY_DEFAULT : NOW_DEFAULT;
  const field = defaultValueField(draft, draft.label);
  const value = normalizeFormValue(field, draft.defaultValue);
  const offered = new Set(field.picklist?.map((option) => option.storedValue));
  // A default that was one of the removed options is no longer a default.
  if (field.dataType === "picklist" && typeof value === "string" && !offered.has(value))
    return null;
  if (Array.isArray(value)) {
    const kept = value.filter(
      (item): item is string => typeof item === "string" && offered.has(item),
    );
    return kept.length ? kept : null;
  }
  // An unchecked box is the empty state, not a default of its own.
  return value === false ? null : (value as FieldProperties["defaultValue"]);
}

function propertiesOf(draft: FieldDraft) {
  const settings = settingsOf(draft.kind, draft.field);
  const value = settings.defaultValue ? defaultOf(draft) : null;
  return {
    label: draft.label.trim(),
    required: settings.required && draft.required,
    readOnly: settings.autoNumber || settings.formula || settings.rollup || draft.readOnly,
    ...(settings.unique ? { unique: draft.unique } : {}),
    ...(settings.maxLength && draft.maxLength ? { maxLength: Number(draft.maxLength) } : {}),
    ...((settings.decimals || ((settings.formula || settings.rollup) && resultDecimals(draft))) &&
    draft.decimals
      ? { decimalPlaces: Number(draft.decimals) }
      : {}),
    ...(settings.formula ? { formula: formulaFormat(draft) } : {}),
    ...(settings.rollup ? { rollup: rollupFormat(draft) } : {}),
    ...(settings.options ? { picklist: picklistOf(draft) } : {}),
    ...(settings.relatedLabel ? { relatedLabel: draft.relatedLabel.trim() } : {}),
    ...(settings.radio ? { radio: { style: draft.radioStyle, show: draft.radioShow } } : {}),
    ...(settings.autoNumber
      ? { autoNumber: { prefix: draft.prefix, start: Number(draft.start), suffix: draft.suffix } }
      : {}),
    ...(draft.tooltip.trim() || draft.field?.tooltip ? { tooltip: draft.tooltip.trim() } : {}),
    ...(value !== null || (draft.field?.defaultValue ?? null) !== null
      ? { defaultValue: value }
      : {}),
  };
}

const VIEWS = { view: true, create: true, edit: true };

/** The field a create command adds. */
export function fieldOf(draft: FieldDraft, taken: Iterable<string>) {
  return {
    apiName: apiNameFromLabel(draft.label, taken),
    dataType: DATA_TYPE(draft),
    unique: false,
    massUpdate: settingsOf(draft.kind).quickCreate && draft.kind !== "multiselectlookup",
    views: { ...VIEWS, quickCreate: settingsOf(draft.kind).quickCreate && draft.quickCreate },
    ...propertiesOf(draft),
    ...(draft.kind === "percent" ? { percent: true as const } : {}),
    ...(LISTS.has(draft.kind) ? { acceptsJsonArray: true } : {}),
    ...(settingsOf(draft.kind).target ? { lookup: { module: draft.target } } : {}),
  };
}

/** Only what the draft changed: a system field refuses properties it does not let go of. */
export function changesOf(draft: FieldDraft, field: CustomizationField): Partial<FieldProperties> {
  const next = {
    ...propertiesOf(draft),
    views: { ...field.views, quickCreate: draft.quickCreate },
  };
  return Object.fromEntries(
    Object.entries(next).filter(
      ([name, value]) => !sameValue(value, field[name as keyof CustomizationField]),
    ),
  );
}
