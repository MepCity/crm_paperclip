import { isMarkableAsHealth } from "@crm/core/compliance/model";
import type { CustomizationField, FieldProperties } from "@crm/core/customization";
import {
  MAX_OPTION_LENGTH,
  MAX_RADIO_OPTIONS,
  UNIQUE_TYPES,
} from "@crm/core/customization/field-types";
import { canUseSet, noneOf } from "@crm/core/customization/global-sets";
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
  SubformColumn,
  SubformFormat,
} from "@crm/core/records";
import {
  DEFAULT_SUBFORM_ROWS,
  FORMULA_RETURN_TYPES,
  FormulaError,
  isFileField,
  isSubform,
  MAX_FIELD_IMAGES,
  MAX_FIXED_ROWS,
  MAX_SUBFORM_COLUMNS,
  MAX_SUBFORM_ROWS,
  maxFilesOf,
  NOW_DEFAULT,
  orderedFormulas,
  rollupType,
  sameValue,
  TODAY_DEFAULT,
} from "@crm/core/records";
import type { ValueImpact } from "@crm/core/records/global-set-service";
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
import { isReplaced } from "../global-sets/replaced";
import type { SetChoice } from "../global-sets/set-draft";
import { apiNameFromLabel } from "./fields-model";

/** What an administrator can choose to add; a percent is a decimal shown with its sign. */
export const FIELD_KINDS = [
  "text",
  "textarea",
  "address",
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
  "subform",
  "imageupload",
  "fileupload",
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
  /** The name of the subform of this module whose rows these are. */
  subform?: string;
};

export type RollupDraft = {
  module: string;
  field: string;
  function: RollupFunction;
  aggregate: string;
  /** Adds up the rows of a subform of the module. */
  subform: boolean;
  /** Null for conditions nested deeper than the editor shows, which come from the API. */
  criteria: CriteriaDraft | null;
};

/** One column of a drafted subform, edited like a field of its own. */
export type ColumnDraft = {
  key: string;
  draft: FieldDraft;
  /** The fixed rows set its values. */
  given: boolean;
};
export type SubformDraft = {
  type: SubformFormat["type"];
  columns: ColumnDraft[];
  maxRows: string;
  reorder: boolean;
  /** Keys of columns; empty for none. */
  bulkAdd: string;
  title: string;
  /** Per given column, by its key, the key of the option the row stands for. */
  rows: { id: string; values: Record<string, string> }[];
  removed?: readonly string[];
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
  /** Personal health data; its ways out are limited in the compliance settings. */
  health: boolean;
  maxLength: string;
  decimals: string;
  tooltip: string;
  options: DraftOption[];
  /** The global set the values come from; empty for a list of the field's own. */
  globalSet: string;
  /** What the set offers. */
  setOptions: readonly PicklistOption[];
  /**
   * What the values of a field that joins the set ask for; null while the server is asked, absent
   * for a field that does not join one.
   */
  join?: readonly ValueImpact[] | null;
  /** The value of the set for each one that records hold. */
  replace: Record<string, string>;
  target: string;
  /** Title of the list on the pages of the linked records. */
  relatedLabel: string;
  historyTracking?: FieldDefinition["historyTracking"];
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
  subform: SubformDraft;
  /** How many files the field holds. */
  maxFiles: string;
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
const LISTS: ReadonlySet<FieldKind> = new Set([
  "multiselectpicklist",
  "multiselectlookup",
  "subform",
  "imageupload",
  "fileupload",
]);

const VIEWS = { view: true, create: true, edit: true };

let optionKeys = 0;
export const newOption = (label = "", existing?: PicklistOption): DraftOption => ({
  key: `option-${++optionKeys}`,
  label,
  ...(existing ? { existing } : {}),
  ...(existing?.color ? { color: existing.color } : {}),
});

const foldOption = (text: string) => text.trim().toLocaleLowerCase("tr");
const isStarterEmpty = (option: DraftOption) =>
  !option.existing && !option.label.trim() && !option.color;

/** Whether clipboard text carries more than one non-empty line. */
export function hasMultipleLines(text: string): boolean {
  let count = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim()) count++;
    if (count > 1) return true;
  }
  return false;
}

export type BulkOptionsResult =
  | {
      ok: true;
      options: DraftOption[];
      added: number;
      skipped: number;
      /** Key of the last option added, for moving focus after pasting in place. */
      lastAddedKey?: string;
    }
  | {
      ok: false;
      error: DraftError;
    };

/**
 * Adds newline-separated options with the same trim, duplicate, length and count rules as save.
 * Untouched empty starter rows are replaced instead of kept. When `insertAt` is given, inserts in
 * place of an empty row or right after a filled row; otherwise appends to the end.
 */
export function mergeBulkOptions(
  options: readonly DraftOption[],
  raw: string,
  {
    insertAt,
    maxOptions,
    maxLength = MAX_OPTION_LENGTH,
  }: { insertAt?: number; maxOptions?: number; maxLength?: number } = {},
): BulkOptionsResult {
  const lines = raw
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return { ok: true, options: [...options], added: 0, skipped: 0 };

  if (lines.some((line) => line.length > maxLength)) {
    return {
      ok: false,
      error: { key: "settings.fieldEditor.errors.optionLength", values: { max: maxLength } },
    };
  }

  const seenNames = new Set<string>();
  const seenStored = new Set<string>();
  for (const option of options) {
    const trimmed = option.label.trim();
    if (trimmed) seenNames.add(foldOption(trimmed));
    const stored = option.existing?.storedValue ?? trimmed;
    if (stored) seenStored.add(stored);
  }

  const fresh: DraftOption[] = [];
  let skipped = 0;
  for (const line of lines) {
    const folded = foldOption(line);
    if (seenNames.has(folded) || seenStored.has(line)) {
      skipped++;
      continue;
    }
    seenNames.add(folded);
    seenStored.add(line);
    fresh.push(newOption(line));
  }

  if (!fresh.length) return { ok: true, options: [...options], added: 0, skipped };

  let next: DraftOption[];
  if (insertAt === undefined) {
    next = [...options.filter((option) => !isStarterEmpty(option)), ...fresh];
  } else {
    const before: DraftOption[] = [];
    const after: DraftOption[] = [];
    options.forEach((option, index) => {
      if (isStarterEmpty(option)) return;
      if (index <= insertAt) before.push(option);
      else after.push(option);
    });
    next = [...before, ...fresh, ...after];
  }

  if (maxOptions !== undefined && next.length > maxOptions) {
    return {
      ok: false,
      error: { key: "settings.fieldEditor.errors.radioLimit", values: { max: maxOptions } },
    };
  }

  return {
    ok: true,
    options: next,
    added: fresh.length,
    skipped,
    lastAddedKey: fresh.at(-1)?.key,
  };
}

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
  const rows = kind === "subform";
  const address = kind === "address";
  const files = isFileField({ dataType: kind as FieldDataType });
  const stage = Boolean(field?.picklist?.some((option) => option.stage));
  const system = Boolean(field?.id.startsWith("field:"));
  return {
    required: !given,
    readOnly: !given && !address,
    unique: (UNIQUE_TYPES as ReadonlySet<string>).has(kind) || kind === "percent",
    maxLength: LENGTHS[kind],
    decimals: DECIMALS[kind] !== undefined && kind !== "formula" && kind !== "rollup" && !system,
    options: CHOICES.has(kind) && !stage,
    globalSet:
      CHOICES.has(kind) &&
      !stage &&
      (!field || (!field.id.startsWith("system:") && canUseSet(field))),
    radio: kind === "radio",
    stageOptions: stage,
    target: kind === "lookup" || kind === "multiselectlookup",
    relatedLabel: kind === "multiselectlookup",
    autoNumber: kind === "autonumber",
    formula: kind === "formula",
    rollup: kind === "rollup",
    // Product lines of documents have columns of their own that nobody edits.
    subform: rows && (!field || field.subform !== undefined),
    /** The most files the type allows. */
    files: files ? maxFilesOf(kind) : undefined,
    quickCreate: !given && !rows && !files && !address,
    defaultValue: !given && !rows && !files && !address && !stage && !LINKS.has(kind),
    onCreation: kind === "date" || kind === "datetime",
    health:
      !system &&
      isMarkableAsHealth({
        apiName: field?.apiName ?? "",
        dataType: kind === "percent" ? "double" : kind === "radio" ? "picklist" : kind,
      }),
  };
}

let columnKeys = 0;
export const newColumn = (draft = newDraft("", "Accounts", true), given = false): ColumnDraft => ({
  key: `column-${++columnKeys}`,
  draft,
  given,
});
const emptySubform = (columns: ColumnDraft[] = []): SubformDraft => ({
  ...{ type: "standard", maxRows: String(DEFAULT_SUBFORM_ROWS), reorder: true },
  ...{ bulkAdd: "", title: "", rows: [], columns },
});

function subformDraft(subform: SubformFormat): SubformDraft {
  const columns = subform.columns.map((column) =>
    newColumn(draftOf(columnField(column), ""), column.given === true),
  );
  const keyOf = (name: string | undefined) =>
    columns.find(({ draft }) => draft.field?.apiName === name)?.key ?? "";
  return {
    ...{ type: subform.type, reorder: subform.reorder, columns },
    maxRows: String(subform.maxRows),
    bulkAdd: subform.bulkAdd ? keyOf(subform.bulkAdd) : "",
    title: subform.title ? keyOf(subform.title) : "",
    rows: (subform.rows ?? []).map(({ id, values }) => ({
      id,
      values: Object.fromEntries(
        columns
          .filter((column) => column.given)
          .map(({ key, draft }) => {
            const stored = values[draft.field?.apiName ?? ""];
            const option = draft.options.find(({ existing }) => existing?.storedValue === stored);
            return [key, option?.key ?? ""];
          }),
      ),
    })),
    ...(subform.removed ? { removed: subform.removed } : {}),
  };
}

export function newDraft(section: string, target: string, column = false): FieldDraft {
  return {
    kind: "text",
    label: "",
    section,
    required: false,
    readOnly: false,
    unique: false,
    quickCreate: false,
    health: false,
    maxLength: "255",
    decimals: "2",
    tooltip: "",
    options: [newOption(), newOption()],
    ...{ globalSet: "", setOptions: [], replace: {} },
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
    rollup: {
      module: "",
      field: "",
      function: "count",
      aggregate: "",
      subform: false,
      criteria: EMPTY_CRITERIA,
    },
    rollupType: "integer",
    subform: emptySubform(column ? [] : [newColumn()]),
    maxFiles: "1",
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
    ...(kind === "picklist" || kind === "radio" ? {} : { historyTracking: undefined }),
    maxLength: String(LENGTHS[kind] ?? ""),
    decimals: String(DECIMALS[kind] ?? ""),
    // Pictures come in sets; a second file has to be asked for, as in the reference.
    maxFiles: kind === "imageupload" ? String(MAX_FIELD_IMAGES) : "1",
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
    health: field.health === true,
    maxLength: field.maxLength === undefined ? "" : String(field.maxLength),
    decimals: field.decimalPlaces === undefined ? "" : String(field.decimalPlaces),
    tooltip: field.tooltip ?? "",
    options: (field.picklist ?? []).map((option) => newOption(option.displayValue, option)),
    globalSet: field.globalSet ?? "",
    setOptions: field.globalSet ? (field.picklist ?? []) : [],
    replace: {},
    target: field.lookup?.module ?? "",
    relatedLabel: field.relatedLabel ?? "",
    ...(field.historyTracking ? { historyTracking: field.historyTracking } : {}),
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
      subform: field.rollup?.subform === true,
      criteria: draftFromCriteria(field.rollup?.criteria ?? null, timeZone),
    },
    rollupType: field.rollup ? field.dataType : null,
    subform: field.subform ? subformDraft(field.subform) : emptySubform(),
    maxFiles: String(field.upload?.maxFiles ?? 1),
    radioStyle: field.radio?.style ?? "radio",
    radioShow: field.radio?.show ?? "all",
    onCreation,
    defaultValue: onCreation ? null : (value as FieldValue),
  };
}

/** The draft with its values from a set, or from the field itself again. */
export function withGlobalSet(draft: FieldDraft, set: SetChoice | undefined): FieldDraft {
  const { join: _, ...rest } = draft;
  const back = set !== undefined && set.id === draft.field?.globalSet;
  const none = noneOf(draft.field?.picklist);
  const setOptions = back ? (draft.field?.picklist ?? []) : set ? [...none, ...set.options] : [];
  // The same name is the same default in the other list.
  const names = new Map(picklistOf(draft).map((o) => [o.storedValue, o.displayValue]));
  const next: FieldDraft = { ...rest, globalSet: set?.id ?? "", setOptions, replace: {} };
  const offered = picklistOf(next);
  const same = (value: unknown) =>
    offered.find(({ displayValue }) => displayValue === names.get(String(value)))?.storedValue;
  const { defaultValue } = draft;
  const kept = Array.isArray(defaultValue)
    ? defaultValue.flatMap((value) => same(value) ?? [])
    : defaultValue === null
      ? null
      : (same(defaultValue) ?? null);
  return { ...next, defaultValue: Array.isArray(kept) && !kept.length ? null : kept };
}

function picklistOf(draft: FieldDraft): PicklistOption[] {
  if (draft.globalSet) return [...draft.setOptions];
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

export type DraftError = {
  key: MessageKey;
  values?: Record<string, string | number>;
  /** The column of the subform it is about. */
  column?: string;
};

/** Whether results of a calculated field have decimals to choose. */
export const resultDecimals = (draft: FieldDraft) =>
  ["double", "currency"].includes(DATA_TYPE(draft));

/** What the rollup adds up: the records of a module or the rows of a subform. */
export const relatedOf = (
  { module, field }: Pick<RollupDraft, "module" | "field">,
  related: readonly RelatedModule[],
) => related.find((entry) => entry.module === module && entry.links.includes(field));

/** The draft with another choice for its rollup, without what no longer fits it. */
export function withRollup(
  draft: FieldDraft,
  change: Partial<RollupDraft>,
  related: readonly RelatedModule[],
): Partial<FieldDraft> {
  const next = { ...draft.rollup, ...change };
  const source = relatedOf(next, related);
  next.subform = source?.subform !== undefined;
  const typeOf = () => {
    const aggregate = source?.fields.find((field) => field.apiName === next.aggregate);
    return rollupType(next.function, aggregate);
  };
  const moved = source !== relatedOf(draft.rollup, related);
  if (moved) next.criteria = EMPTY_CRITERIA;
  if (moved || !typeOf()) next.aggregate = "";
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
    ...(rollup.subform ? { subform: true as const } : {}),
  };
};

function rollupError(
  { rollup, rollupType: type }: FieldDraft,
  related: readonly RelatedModule[],
): DraftError | null {
  if (!rollup.module || !rollup.field) return { key: "settings.fieldEditor.errors.rollupModule" };
  if (!type) return { key: "settings.fieldEditor.errors.rollupField" };
  const fields = relatedOf(rollup, related)?.fields ?? [];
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

/** A column with the identity a field has, for the editors that read fields. */
export const columnField = (column: SubformColumn): CustomizationField =>
  ({
    ...column,
    id: column.apiName,
    lifecycle: "active",
    required: column.required === true,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: { ...VIEWS, quickCreate: false },
    custom: true,
  }) as unknown as CustomizationField;

/** The subforms whose rows a field in this module can add up. */
export function relatedSubforms(
  module: string,
  fields: readonly CustomizationField[],
): RelatedModule[] {
  return fields.filter(isSubform).map(({ apiName, label, subform }) => ({
    module,
    links: [apiName],
    subform: label,
    fields: subform.columns.map(columnField),
  }));
}

/** The columns as they will be stored; new ones are named after their labels. */
export function columnsOf({ columns, removed = [] }: SubformDraft): SubformColumn[] {
  const taken = ["id", ...removed];
  for (const { draft } of columns) if (draft.field) taken.push(draft.field.apiName);
  return columns.map(({ draft, given }): SubformColumn => {
    const apiName = draft.field?.apiName ?? apiNameFromLabel(draft.label, taken);
    taken.push(apiName);
    const settings = settingsOf(draft.kind);
    const { label, required, tooltip, maxLength, decimalPlaces, formula, picklist, upload } =
      propertiesOf(draft);
    return {
      ...{ apiName, label, dataType: DATA_TYPE(draft) },
      ...(required && !given ? { required: true as const } : {}),
      ...(given ? { given: true as const } : {}),
      ...(maxLength ? { maxLength } : {}),
      ...(decimalPlaces === undefined ? {} : { decimalPlaces }),
      ...(draft.kind === "percent" ? { percent: true as const } : {}),
      ...(picklist ? { picklist } : {}),
      ...(settings.target ? { lookup: { module: draft.target } } : {}),
      ...(formula ? { formula } : {}),
      ...(upload ? { upload } : {}),
      ...(tooltip ? { tooltip } : {}),
    };
  });
}

function subformFormat(subform: SubformDraft): SubformFormat {
  const columns = columnsOf(subform);
  const nameOf = (key: string) =>
    columns[subform.columns.findIndex((column) => column.key === key)]?.apiName;
  const fixed = subform.type === "fixed";
  const [bulkAdd, title] = [fixed ? undefined : nameOf(subform.bulkAdd), nameOf(subform.title)];
  return {
    ...{ type: subform.type, columns, reorder: !fixed && subform.reorder },
    maxRows: fixed ? Math.max(1, subform.rows.length) : Number(subform.maxRows),
    ...(bulkAdd ? { bulkAdd } : {}),
    ...(title ? { title } : {}),
    ...(fixed
      ? {
          rows: subform.rows.map(({ id, values }) => ({
            id,
            values: Object.fromEntries(
              subform.columns.flatMap((column, index) => {
                if (!column.given) return [];
                const at = column.draft.options.findIndex(({ key }) => key === values[column.key]);
                const name = columns[index]?.apiName ?? "";
                return [[name, columns[index]?.picklist?.[at]?.storedValue ?? ""]];
              }),
            ),
          })),
        }
      : {}),
    ...(subform.removed ? { removed: subform.removed } : {}),
  };
}

function subformError(subform: SubformDraft, module: string): DraftError | null {
  const error = (key: string, values?: DraftError["values"]) => ({
    key: `settings.fieldEditor.errors.${key}` as MessageKey,
    ...(values ? { values } : {}),
  });
  const fields = columnsOf(subform).map(columnField);
  for (const [index, { draft }] of subform.columns.entries()) {
    const problem = draftError(
      draft,
      fields.filter((_, other) => other !== index),
      module,
    );
    if (problem) return { ...problem, column: draft.label.trim() || String(index + 1) };
  }
  const entered = subform.columns.filter(({ given, draft }) => !given && draft.kind !== "formula");
  if (!entered.length || subform.columns.length > MAX_SUBFORM_COLUMNS)
    return error("subformColumns", { max: MAX_SUBFORM_COLUMNS });
  if (subform.type === "standard") {
    const rows = whole(subform.maxRows) ? Number(subform.maxRows) : 0;
    return rows < 1 || rows > MAX_SUBFORM_ROWS
      ? error("subformMaxRows", { max: MAX_SUBFORM_ROWS })
      : null;
  }
  const given = subform.columns.filter((column) => column.given);
  if (!given.length) return error("subformGiven");
  const complete = subform.rows.every(({ values }) =>
    given.every(({ key, draft }) => draft.options.some((option) => option.key === values[key])),
  );
  return !complete || !subform.rows.length || subform.rows.length > MAX_FIXED_ROWS
    ? error("subformRows", { max: MAX_FIXED_ROWS })
    : null;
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
  if (draft.join === null) return { key: "settings.fieldEditor.globalSet.mapLoading" };
  if (draft.join && !isReplaced(draft.join, draft.replace))
    return { key: "settings.globalSets.errors.replace" };
  if (settings.options && !draft.globalSet) {
    if (!draft.options.length) return { key: "settings.fieldEditor.errors.options" };
    if (draft.options.some((option) => !option.label.trim()))
      return { key: "settings.fieldEditor.errors.optionEmpty" };
    if (draft.options.some((option) => option.label.trim().length > MAX_OPTION_LENGTH))
      return {
        key: "settings.fieldEditor.errors.optionLength",
        values: { max: MAX_OPTION_LENGTH },
      };
    const names = draft.options.map((option) => fold(option.label));
    const stored = picklistOf(draft).map((option) => option.storedValue);
    if (new Set(names).size !== names.length || new Set(stored).size !== stored.length)
      return { key: "settings.fieldEditor.errors.optionExists" };
  }
  if (draft.historyTracking?.enabled && !draft.historyTracking.label.trim())
    return { key: "settings.fieldEditor.errors.historyLabel" };
  if (settings.relatedLabel && !draft.relatedLabel.trim())
    return { key: "settings.fieldEditor.errors.relatedLabel" };
  if (settings.radio && picklistOf(draft).length > MAX_RADIO_OPTIONS)
    return { key: "settings.fieldEditor.errors.radioLimit", values: { max: MAX_RADIO_OPTIONS } };
  if (settings.formula) return formulaError(draft, others, module);
  if (settings.rollup) return rollupError(draft, related);
  if (settings.subform) return subformError(draft.subform, module);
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

const valuesOf = (draft: FieldDraft): Pick<CustomizationField, "picklist" | "globalSet"> =>
  draft.globalSet ? { globalSet: draft.globalSet } : { picklist: picklistOf(draft) };

function propertiesOf(draft: FieldDraft) {
  const settings = settingsOf(draft.kind, draft.field);
  const value = settings.defaultValue ? defaultOf(draft) : null;
  return {
    label: draft.label.trim(),
    required: settings.required && draft.required,
    readOnly: settings.autoNumber || settings.formula || settings.rollup || draft.readOnly,
    ...(settings.unique ? { unique: draft.unique } : {}),
    ...(draft.health || draft.field?.health ? { health: settings.health && draft.health } : {}),
    ...(settings.maxLength && draft.maxLength ? { maxLength: Number(draft.maxLength) } : {}),
    ...((settings.decimals || ((settings.formula || settings.rollup) && resultDecimals(draft))) &&
    draft.decimals
      ? { decimalPlaces: Number(draft.decimals) }
      : {}),
    ...(settings.formula ? { formula: formulaFormat(draft) } : {}),
    ...(settings.rollup ? { rollup: rollupFormat(draft) } : {}),
    ...(settings.subform ? { subform: subformFormat(draft.subform) } : {}),
    ...(settings.files ? { upload: { maxFiles: Number(draft.maxFiles) } } : {}),
    ...(settings.options ? valuesOf(draft) : {}),
    ...(settings.relatedLabel ? { relatedLabel: draft.relatedLabel.trim() } : {}),
    ...(DATA_TYPE(draft) === "picklist" && draft.historyTracking
      ? {
          historyTracking: {
            ...draft.historyTracking,
            label:
              draft.historyTracking.label.trim() ||
              draft.field?.historyTracking?.label ||
              draft.label.trim(),
          },
        }
      : {}),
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

/** The field a create command adds. */
export function fieldOf(draft: FieldDraft, taken: Iterable<string>) {
  return {
    apiName: apiNameFromLabel(draft.label, taken, draft.kind === "address"),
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
    ...(field.globalSet && !draft.globalSet ? { globalSet: null } : {}),
    ...(draft.kind === "address" ? { readOnly: field.readOnly } : {}),
    views: { ...field.views, quickCreate: draft.quickCreate },
  };
  return Object.fromEntries(
    Object.entries(next).filter(
      ([name, value]) => !sameValue(value, field[name as keyof CustomizationField]),
    ),
  );
}
