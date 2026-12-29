import { LAST_ACTIVITY_TIME, RELATED_ACTIVITIES } from "../activity-automation/record-activity";
import { alarmValue } from "../activity-automation/values";
import { append } from "../append";
import {
  AppError,
  ConflictError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  ValidationError,
} from "../errors";
import {
  DEFAULT_ORGANIZATION_TIME_ZONE,
  type FormatOptions,
  isRecordDay,
  isValidTimeZone,
  losesNumericDigits,
  NAME_PART_FIELDS,
  type NumberFormatId,
  nameParts,
  parseNumberInput,
  wallClockToInstant,
  withoutSalutation,
  zonedDay,
} from "../format";
import { enteredField, isClosed, looksMasked, type MaskedType } from "../masking/model";
import { isCheckbox } from "../records/checkboxes";
import {
  type FieldDefinition,
  type FieldValue,
  type ListView,
  lookupTargetModules,
  type ModuleMetadata,
  type PicklistOption,
  type RecordData,
  type RecordService,
  type RecordWriteOptions,
  WHOLE_READ_PAGE_SIZE,
} from "../records/contract";
import { isFileField, isImageField, isRecordFileId } from "../records/files";
import { bundleOf } from "../records/fixture/made/store";
import { LOCK_FIELD } from "../records/locking";
import { isMultiLookup, singleLookup, storedLinks } from "../records/multi-lookup";
import { emailField } from "../records/person";
import { HISTORY_DAYS, HISTORY_HOURS } from "../records/picklist-history";
import { isOpenPicklist } from "../records/picklist-policy";
import { isRestricted } from "../records/restrictions";
import { isBlankRow, type SubformRow, subformRows } from "../records/subform";
import { organisationTaxes, type TaxDefinition } from "../records/tax";
import type { OrgContext } from "../tenancy/types";
import { foldCase } from "../text";
import { turnTaker } from "../turns";
import { isColumnFormat, numberFormatOf, readDate } from "./column-format";
import {
  type DependentPlan,
  type DependentSource,
  dependentColumns,
  dependentFields,
  documentItemsField,
  groupDependent,
  isProductList,
} from "./dependents";
import type { Upload } from "./history";
import {
  type ColumnFormat,
  type DateOrder,
  formatKind,
  isDottedIdHeader,
  isReferenceType,
  matchPicklistOption,
  matchPicklistOptions,
  normalizeKey,
  OPTION_SEPARATOR,
} from "./mapping";
import { shownCell } from "./shown-cell";
import { DATE_CELL, hasReasons, lineOf, NUMBER_CELL, TEXT_CELL } from "./source-table";
import {
  type Actor,
  englishLocale,
  type FieldMapping,
  type ImportJob,
  type ImportRowResult,
  type ImportSettings,
  type RefusedRows,
  type TransferDependencies,
  type TransferLocale,
  type TransferModule,
} from "./types";

/** Characters of skipped and failed rows that are kept for a download. */
const REFUSED_CHARACTERS = 5_000_000;

const DEFAULT_MATCH: Readonly<Record<string, string>> = {
  Leads: "Email",
  Contacts: "Email",
  Accounts: "Account_Name",
  Deals: "Deal_Name",
  Campaigns: "Campaign_Name",
  Tasks: "id",
  Events: "id",
  Calls: "id",
  Solutions: "id",
  Cases: "id",
  Products: "Product_Name",
  Quotes: "Subject",
  Sales_Orders: "Subject",
  Purchase_Orders: "Subject",
  Invoices: "Subject",
  Vendors: "Vendor_Name",
  Price_Books: "Price_Book_Name",
  Services__s: "Service_Name",
  Appointments__s: "id",
  Partner_Companies: "Partner_Company_Name",
  Partner_Contacts: "Email",
  Deal_Registrations: "id",
  Projects: "Project_Name",
  Notes: "id",
};
/** Two records of a made module can share a name, so its records are recognized by their id. */
export const defaultMatch = (module: TransferModule): string => DEFAULT_MATCH[module] ?? "id";
const historyImportFields = (metadata: ModuleMetadata) =>
  metadata.fields
    .filter(
      (field) => !["id", "Currency", "Exchange_Rate"].includes(field.apiName) && !isClosed(field),
    )
    .map((field) => ({
      ...field,
      // A row keeps the number its parent had then; nothing is numbered here.
      ...(field.dataType === "autonumber" ? { dataType: "text" as const } : {}),
      readOnly: false,
      required:
        field.apiName === metadata.picklistHistory?.parentField ||
        field.apiName === "Modified_By" ||
        field.apiName === "Modified_Time",
      views: { ...field.views, create: true },
    }));

const managed = new Set([
  "id",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  LAST_ACTIVITY_TIME,
  LOCK_FIELD,
]);
export const writable = (field: FieldDefinition) =>
  !field.readOnly &&
  !managed.has(field.apiName) &&
  field.dataType !== "autonumber" &&
  field.dataType !== "subform" &&
  !isFileField(field) &&
  !isImageField(field) &&
  (field.views.create || field.views.edit);
function coerceBoolean(field: FieldDefinition, raw: string): boolean {
  const word = normalizeKey(raw);
  if (["true", "yes", "evet", "1"].includes(word)) return true;
  if (["false", "no", "hayir", "0"].includes(word)) return false;
  throw new RowError("invalid_value", field.apiName);
}

const TIME_FIELDS = new Set(["Created_Time", "Modified_Time", LAST_ACTIVITY_TIME]);
const ACTOR_FIELDS = new Set(["Created_By", "Modified_By"]);
const isAddedAutoNumber = (field: FieldDefinition) =>
  field.dataType === "autonumber" && field.autoNumber !== undefined;
/** Writable fields plus the system values that a file can carry over. */
export const importable = (field: FieldDefinition) =>
  (writable(field) &&
    (!isReferenceType(field.dataType) ||
      field.dataType === "ownerlookup" ||
      lookupTargetModules(field).length > 0)) ||
  (TIME_FIELDS.has(field.apiName) && field.dataType === "datetime") ||
  (!isClosed(field) &&
    ((field.apiName === LOCK_FIELD && field.dataType === "boolean") ||
      (ACTOR_FIELDS.has(field.apiName) && field.dataType === "ownerlookup") ||
      isAddedAutoNumber(field)));
/** An API mapping can name an image column, but the mapping screen never offers it. */
const canMapImage = (field: FieldDefinition) =>
  isImageField(field) && !isClosed(field) && !field.readOnly && field.views.create;

/** Files named by mapped image cells, including replacements for empty cells. */
export function importImageIds(
  metadata: ModuleMetadata,
  upload: Upload,
  settings: ImportSettings,
): string[] {
  if (settings.mode === "update") return [];
  const images = new Set(metadata.fields.filter(canMapImage).map((field) => field.apiName));
  const columns = settings.mapping.filter(({ field }) => field && images.has(field));
  const ids = new Set<string>();
  for (const { column, replaceEmptyWith } of columns)
    for (const row of upload.rows) {
      const id = (row[column] || replaceEmptyWith || "").trim();
      if (isRecordFileId(id)) ids.add(id);
    }
  return [...ids];
}
/** The form of a call has no owner to choose, but a file says whose call it was. */
const isCallOwner = (module: TransferModule, field: FieldDefinition) =>
  module === "Calls" && field.apiName === "Owner" && !field.readOnly;

/** The field whose target module `$se_module` names: what a note or an activity belongs to. */
const parentField = (module: TransferModule) =>
  module === "Notes"
    ? "Parent_Id"
    : module === "Appointments__s"
      ? "Appointment_For"
      : RELATED_ACTIVITIES.has(module)
        ? "What_Id"
        : undefined;

/** The CSV discriminator narrows the parent field; it is never stored as a record field. */
export function importMetadata(shown: ModuleMetadata, module: TransferModule): ModuleMetadata {
  if (shown.picklistHistory) {
    const fields = historyImportFields(shown);
    if (module === "DealHistory") {
      const days = fields.find(({ apiName }) => apiName === "Stage_Duration_Calendar_Days");
      if (days) {
        days.label = "Duration (Days)";
        fields.push({
          ...days,
          apiName: HISTORY_HOURS,
          label: "Duration (Hours)",
          dataType: "double",
        });
      }
    }
    return { ...shown, fields };
  }
  // Whoever only sees a mask still enters a value of the field's own kind.
  const optOut = shown.fields.find(({ apiName }) => apiName === "Email_Opt_Out");
  const metadata = {
    ...shown,
    fields: shown.fields.map(enteredField).map((field) =>
      ["Leads", "Contacts"].includes(module) &&
      field.apiName === "Unsubscribed_Mode" &&
      optOut &&
      writable(optOut) &&
      !isClosed(field)
        ? {
            ...field,
            readOnly: false,
            views: { ...field.views, create: optOut.views.create, edit: optOut.views.edit },
          }
        : isCallOwner(module, field) && field.views.view && !isClosed(field)
          ? { ...field, views: { ...field.views, create: true, edit: true } }
          : field,
    ),
  };
  const name = parentField(module);
  const parent = metadata.fields.find((field) => field.apiName === name && writable(field));
  if (!parent) return metadata;
  return {
    ...metadata,
    fields: [
      ...metadata.fields,
      {
        ...parent,
        apiName: "$se_module",
        label: "Related Module",
        dataType: "text",
        required: false,
        unique: false,
        lookup: undefined,
      },
    ],
  };
}
export const normalizeHeader = normalizeKey;

/**
 * Reads a source timestamp as a UTC instant. Accepts ISO 8601 (space or T, optional fraction,
 * zone `Z` or `+03:00`) and day.month.year / day/month/year with an optional time. A value with
 * no zone is read as wall-clock time in `timeZone`. Returns null when it is not a date.
 */
export function parseSourceTime(
  raw: string,
  timeZone: string = DEFAULT_ORGANIZATION_TIME_ZONE,
): string | null {
  const text = raw.trim();
  const iso =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(
      text,
    );
  const local = /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
    text,
  );
  const parts = iso
    ? { y: iso[1], mo: iso[2], d: iso[3], h: iso[4], mi: iso[5], s: iso[6], zone: iso[7] }
    : local
      ? {
          y: local[3],
          mo: local[2],
          d: local[1],
          h: local[4],
          mi: local[5],
          s: local[6],
          zone: undefined,
        }
      : null;
  if (!parts) return null;
  const [y, mo, d, h, mi, sec] = [parts.y, parts.mo, parts.d, parts.h, parts.mi, parts.s].map(
    (v) => (v === undefined ? 0 : Number(v)),
  ) as [number, number, number, number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, sec));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d ||
    h > 23 ||
    mi > 59 ||
    sec > 59 ||
    !isRecordDay(date.toISOString().slice(0, 10))
  )
    return null;
  if (!parts.zone) {
    const zone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_ORGANIZATION_TIME_ZONE;
    return new Date(wallClockToInstant(date.getTime(), zone)).toISOString();
  }
  const offset = /^([+-])(\d{2}):?(\d{2})?$/.exec(parts.zone);
  if (offset) {
    const minutes = Number(offset[2]) * 60 + Number(offset[3] ?? 0);
    date.setTime(date.getTime() - (offset[1] === "-" ? -minutes : minutes) * 60_000);
  }
  return date.toISOString();
}

/** Reads a source day; a full timestamp gives the day it falls on in `timeZone`. */
export function parseSourceDay(
  raw: string,
  timeZone: string = DEFAULT_ORGANIZATION_TIME_ZONE,
): string | null {
  const zoned = /\d:\d{2}.*(Z|[+-]\d{2}(:?\d{2})?)$/i.test(raw.trim());
  const instant = parseSourceTime(raw, zoned ? timeZone : "UTC");
  if (!instant) return null;
  return zoned ? zonedDay(new Date(instant), timeZone) : instant.slice(0, 10);
}

/**
 * True when every non-empty cell of a column is a date-time. Auto Mapping uses it to keep such a
 * column off a picklist field (the reference "Reminder" column holds a time, ours an offset).
 */
export function isTimestampColumn(rows: readonly (readonly string[])[], column: number): boolean {
  let seen = false;
  for (const row of rows) {
    const cell = (row[column] ?? "").trim();
    if (!cell) continue;
    if (!/\d[:.\-/]\d/.test(cell) || parseSourceTime(cell, "UTC") === null) return false;
    seen = true;
  }
  return seen;
}

const MINUTES = { mins: 1, hrs: 60, days: 1440 } as const;
/**
 * The reminder of an activity written as the time it goes off, in the form the field stores: an
 * offset before the start of a call, a fixed time for a task. Undefined when it is no time.
 */
function reminderAt(
  field: FieldDefinition,
  module: TransferModule,
  value: string,
  start: string | undefined,
  timeZone: string,
): FieldValue | undefined {
  const isTask = module === "Tasks" && field.apiName === "Remind_At";
  if (!isTask && !(module === "Calls" && field.apiName === "Reminder")) return undefined;
  const instant = parseSourceTime(value, timeZone);
  if (!instant) return undefined;
  if (isTask)
    return alarmValue({ frequency: "NONE", action: "POPUP", trigger: { kind: "at", instant } });
  const begins = start && parseSourceTime(start, timeZone);
  if (!begins) return undefined;
  const before = (Date.parse(begins) - Date.parse(instant)) / 60_000;
  return field.picklist?.find(({ storedValue }) => {
    if (before === 0) return storedValue === "none";
    const [, count, unit] = /^(\d+) (mins|hrs|days)$/.exec(storedValue) ?? [];
    return unit && Number(count) * MINUTES[unit as keyof typeof MINUTES] === before;
  })?.storedValue;
}

/** A typed name without the choice of the module's own salutation that it begins with. */
function untitled(
  name: string,
  salutation: FieldDefinition,
  labels: (option: PicklistOption) => readonly string[],
): string {
  const titles = new Set(
    (salutation.picklist ?? [])
      .flatMap((option) => [option.displayValue, option.storedValue, ...labels(option)])
      .map(normalizeKey),
  );
  const [first = "", ...rest] = name.trim().split(/\s+/);
  return rest.length && titles.has(normalizeKey(first)) ? rest.join(" ") : name;
}
export function matchFields(
  metadata: ModuleMetadata,
  module: TransferModule,
  locale: TransferLocale = englishLocale,
) {
  return [
    { field: "id", label: locale.recordIdLabel },
    ...metadata.fields
      .filter(
        (field) =>
          // Matching would tell somebody who only sees a mask which value is behind it.
          field.apiName !== "id" &&
          !isClosed(field) &&
          (field.unique || field.apiName === defaultMatch(module)),
      )
      .map((field) => ({ field: field.apiName, label: locale.fieldLabel(module, field) })),
  ];
}
/** The field that names a record, used to show and to look up related records. */
export function nameFieldOf(metadata: ModuleMetadata): FieldDefinition | undefined {
  // The module's own answer; its labels are for people, who may change them.
  const name = bundleOf(metadata.apiName)?.displayNameField;
  return name === "id" ? undefined : metadata.fields.find(({ apiName }) => apiName === name);
}
const isReference = (field: FieldDefinition) => isReferenceType(field.dataType);
/** The ready-made view a module starts with, which is the one of all its records. */
export async function allView(records: Pick<RecordService, "listViews">, module: string) {
  const views = await records.listViews(module);
  const view = views.find(({ systemDefined, isDefault }) => systemDefined && isDefault);
  if (!view) throw new NotFoundError(errorText("viewNotFound", "View not found."));
  return view;
}
/** Definitions as one part of a run sees them; its unit keeps every change of them out. */
const definitions = new WeakMap<
  RecordService,
  Map<string, { metadata: Promise<ModuleMetadata>; view: Promise<ListView> }>
>();
function definitionOf(records: RecordService, module: string) {
  const known = definitions.get(records) ?? new Map();
  definitions.set(records, known);
  let definition = known.get(module);
  if (!definition) {
    definition = { metadata: records.getModule(module), view: allView(records, module) };
    // Whoever needs one of them hears of its failure.
    definition.metadata.catch(() => {});
    definition.view.catch(() => {});
    known.set(module, definition);
  }
  return definition;
}
async function matching(
  records: RecordService,
  module: string,
  field: string,
  value: string | number,
  accountId?: string,
): Promise<readonly RecordData[]> {
  if (field === "id") {
    try {
      return [await records.get(module, String(value))];
    } catch (error) {
      if (isAppError(error) && error.code === "not_found") return [];
      throw error;
    }
  }
  const view = await definitionOf(records, module).view;
  const named = { field, comparator: "equal" as const, value };
  // More than one match is all that has to be known, never how many.
  const { records: matches } = await records.list(module, {
    viewId: view.id,
    page: 1,
    perPage: 10,
    filters: accountId ? { groupOperator: "and", group: [ofAccount(accountId), named] } : named,
  });
  return matches;
}
const ACCOUNT = "Account_Name";
const ofAccount = (id: string) => ({
  field: ACCOUNT,
  comparator: "equal" as const,
  value: { module: "Accounts", id },
});
const accountOf = ({ fields }: RecordData) => {
  const account = fields[ACCOUNT];
  return account && typeof account === "object" && "id" in account ? account.id : undefined;
};
class RowError extends Error {
  constructor(
    readonly code: string,
    readonly field?: string,
    readonly details?: Partial<Pick<ImportRowResult, "fileName" | "row" | "value" | "systemRate">>,
  ) {
    super(code);
  }
}
function validateColumns(
  fields: readonly FieldDefinition[],
  upload: Upload,
  mappingItems: FieldMapping[],
  allowed: (field: FieldDefinition) => boolean,
) {
  const seen = new Set<string>();
  const columns = new Set<number>();
  for (const mapping of mappingItems) {
    if (
      !Number.isInteger(mapping.column) ||
      mapping.column < 0 ||
      mapping.column >= upload.headers.length ||
      columns.has(mapping.column)
    )
      throw new ValidationError({ mapping: ["Choose distinct source columns."] });
    columns.add(mapping.column);
    if (mapping.field === null) continue;
    if (seen.has(mapping.field))
      throw new AppError("mapping_duplicate_field", "Map each field once.");
    seen.add(mapping.field);
    if (
      mapping.field !== "id" &&
      !fields.some((field) => field.apiName === mapping.field && allowed(field))
    )
      throw new AppError(
        "mapping_system_field",
        errorText("chooseWritableFields", "Choose writable fields."),
      );
    const type = fields.find((field) => field.apiName === mapping.field)?.dataType ?? "";
    if (mapping.format !== undefined && !isColumnFormat(type, mapping.format))
      throw new ValidationError({ mapping: ["Choose a format that fits the field."] });
  }
  return seen;
}

export function planDependents(
  metadata: ModuleMetadata,
  main: Upload,
  sources: readonly DependentSource[],
): DependentPlan[] {
  const fields = dependentFields(metadata, main.module);
  const seen = new Set<string>();
  return sources.map((source) => {
    const field = fields.find((field) => field.apiName === source.upload.dependentField);
    if (!field || seen.has(field.apiName))
      throw new AppError(
        "mapping_system_field",
        errorText("chooseWritableFields", "Choose writable fields."),
      );
    seen.add(field.apiName);
    validateColumns(
      dependentColumns(main.module, field),
      source.upload,
      source.settings.mapping,
      writable,
    );
    return groupDependent(main, source, field);
  });
}
/** Answers the field that recognizes existing records, or null when nothing is looked for. */
export function validateMapping(
  metadata: ModuleMetadata,
  module: TransferModule,
  upload: Upload,
  settings: ImportSettings,
  canImportLock = false,
): string | null {
  if (!["add", "update", "both"].includes(settings.mode))
    throw new ValidationError({ mode: ["Invalid import mode."] });
  if (metadata.picklistHistory) {
    if (settings.mode !== "add" || settings.dependents?.length || settings.assignmentRuleId)
      throw new ValidationError({
        mode: [errorText("picklistHistoryImportMode", "Use add mode to import history rows.")],
      });
    const seen = validateColumns(metadata.fields, upload, settings.mapping, () => true);
    if (
      [
        metadata.picklistHistory.parentField,
        metadata.picklistHistory.valueField,
        "Modified_Time",
        "Modified_By",
      ].some((field) => !seen.has(field))
    )
      throw new AppError(
        "mapping_missing_required",
        errorText(
          "picklistHistoryMapping",
          "Map the parent, value, modified time and modified by columns.",
        ),
      );
    return null;
  }
  const mapping =
    settings.mode === "update"
      ? settings.mapping.map((item) =>
          item.field === LOCK_FIELD ? { ...item, field: null } : item,
        )
      : settings.mapping;
  const seen = validateColumns(
    metadata.fields,
    upload,
    mapping,
    (field) =>
      canMapImage(field) || (importable(field) && (field.apiName !== LOCK_FIELD || canImportLock)),
  );
  const defaults = new Set<string>();
  for (const item of settings.defaults) {
    if (defaults.has(item.field))
      throw new AppError("mapping_duplicate_field", "Set each default once.");
    defaults.add(item.field);
    if (!metadata.fields.some((field) => field.apiName === item.field && writable(field)))
      throw new AppError(
        "mapping_system_field",
        errorText("chooseWritableFields", "Choose writable fields."),
      );
  }
  if (
    settings.mode !== "update" &&
    metadata.fields.some(
      (field) =>
        writable(field) &&
        field.required &&
        // Without a column every record gets it unticked.
        !isCheckbox(field) &&
        field.defaultValue == null &&
        !seen.has(field.apiName) &&
        !defaults.has(field.apiName),
    )
  )
    throw new AppError("mapping_missing_required", "Map required fields or provide defaults.");
  if (settings.matchField === null) {
    if (settings.mode !== "add")
      throw new AppError("match_field_required", "Choose the matching field.");
    return null;
  }
  const matchField = settings.matchField ?? defaultMatch(module);
  if (!matchFields(metadata, module).some((item) => item.field === matchField))
    throw new AppError("invalid_match_field", "Choose an allowed matching field.");
  if (settings.mode !== "add" && !seen.has(matchField))
    throw new AppError("match_field_required", "Map the matching field.");
  return matchField;
}
/** Numbers as a program writes them: a decimal point and no grouping. */
export const PLAIN_NUMBERS: FormatOptions = { locale: "en-US", timeZone: "UTC" };

/** A cell with what its file and its column say about it. */
interface SourceCell {
  kind: number;
  format?: ColumnFormat;
}
const isNumeric = (field: FieldDefinition) => formatKind(field.dataType) === "number";
/** The text of a cell as `convert` reads it, and the notation of its numbers. */
function readCell(
  field: FieldDefinition,
  raw: string,
  cell: SourceCell | undefined,
  usual: FormatOptions,
): { text: string; numbers: FormatOptions } {
  if (!cell) return { text: raw, numbers: usual };
  const kind = formatKind(field.dataType);
  if (kind === "number")
    return {
      text: raw,
      numbers:
        cell.kind === NUMBER_CELL
          ? PLAIN_NUMBERS
          : cell.format
            ? numberFormatOf(cell.format as NumberFormatId)
            : usual,
    };
  if (kind === "date") {
    if (cell.kind !== TEXT_CELL || !cell.format) return { text: raw, numbers: usual };
    const text = readDate(raw, cell.format as DateOrder);
    if (text === null) throw new RowError("invalid_value", field.apiName);
    return { text, numbers: usual };
  }
  // A date in a field for text reads as the person writes dates; a number keeps its digits.
  return { text: cell.kind === DATE_CELL ? shownCell(raw, cell.kind, usual) : raw, numbers: usual };
}

function numberCell(field: FieldDefinition, text: string, format: FormatOptions): number {
  const parsed = parseNumberInput(text, format, {
    maximumDigits: field.maxLength,
    integer: field.dataType === "integer",
  });
  if (
    (parsed.kind === "invalid" && parsed.reason === "tooLarge") ||
    (/^-?\d+e[+-]?\d+$/i.test(text) && losesNumericDigits(text, Number(text)))
  )
    throw new RowError("number_too_large", field.apiName);
  if (parsed.kind !== "number") throw new RowError("invalid_value", field.apiName);
  return parsed.value;
}

function actorId(field: string, raw: string, actors: readonly Actor[], idOnly = false): string {
  const byId = actors.filter((actor) => actor.id === raw);
  const key = normalizeKey(raw);
  const candidates =
    byId.length || idOnly ? byId : actors.filter((actor) => normalizeKey(actor.name) === key);
  const [actor] = candidates;
  if (!actor || candidates.length !== 1)
    throw new RowError(candidates.length ? "multiple_matches" : "not_found", field);
  return actor.id;
}

async function convert(
  field: FieldDefinition,
  raw: string,
  records: RecordService,
  actors: readonly Actor[],
  {
    activityReference = false,
    moduleHint,
    idOnly = false,
    accountId,
    locale = englishLocale,
  }: {
    activityReference?: boolean;
    moduleHint?: string;
    idOnly?: boolean;
    /** The related account, which decides among contacts of the same name. */
    accountId?: string | undefined;
    locale?: TransferLocale;
  } = {},
  optionLabels: (option: PicklistOption) => readonly string[] = () => [],
  timeZone: string = DEFAULT_ORGANIZATION_TIME_ZONE,
  numberFormat: FormatOptions = PLAIN_NUMBERS,
): Promise<FieldValue> {
  if (raw === "") return null;
  if (field.dataType === "datetime") {
    const instant = parseSourceTime(raw, timeZone);
    if (!instant) throw new RowError("invalid_value", field.apiName);
    return instant;
  }
  if (field.dataType === "date") {
    const day = parseSourceDay(raw, timeZone);
    if (!day) throw new RowError("invalid_value", field.apiName);
    return day;
  }
  if (isNumeric(field)) return numberCell(field, raw, numberFormat);
  if (field.dataType === "boolean") return coerceBoolean(field, raw);
  if (field.dataType === "picklist" && field.picklist?.length) {
    const option = matchPicklistOption(field.picklist, raw.trim(), optionLabels);
    if (option) return option.storedValue;
    // Address state fields are free text: the options only suggest values.
    if (isOpenPicklist(field)) return raw.trim();
    throw new RowError("invalid_value", field.apiName);
  }
  if (field.dataType === "multiselectpicklist" && field.picklist?.length) {
    const options = matchPicklistOptions(field.picklist, raw, optionLabels);
    if (!options) throw new RowError("invalid_value", field.apiName);
    return options.map((option) => option.storedValue);
  }
  if (field.dataType === "bigint" && !field.acceptsJsonArray) {
    if (!/^-?\d+$/.test(raw.trim())) throw new RowError("invalid_value", field.apiName);
    return raw.trim();
  }
  if (field.dataType === "ownerlookup" && field.acceptsJsonArray) {
    const ids: string[] = [];
    for (const one of raw.split(";").map((item) => item.trim()))
      if (one) ids.push(actorId(field.apiName, one, actors, idOnly));
    return ids;
  }
  if (field.dataType === "ownerlookup") return actorId(field.apiName, raw, actors, idOnly);
  if (isMultiLookup(field)) {
    const refs: FieldValue[] = [];
    // All or none: a list without the record nobody found would look complete.
    for (const name of raw.split(OPTION_SEPARATOR).map((part) => part.trim()))
      if (name)
        refs.push(await convert(singleLookup(field), name, records, actors, { idOnly, locale }));
    return storedLinks(refs);
  }
  if (field.dataType === "lookup" || field.dataType === "multi_module_lookup") {
    const modules = lookupTargetModules(field);
    if (moduleHint && !modules.includes(moduleHint))
      throw new RowError("invalid_value", "$se_module");
    let candidates: { module: string; id: string; ofAccount: boolean }[] = [];
    let unreadable = false;
    for (const module of modules) {
      if (moduleHint && module !== moduleHint) continue;
      let ids: readonly RecordData[];
      try {
        ids = await matching(records, module, "id", raw);
      } catch (error) {
        if (!isAppError(error)) throw error;
        if (error.code === "forbidden") {
          if (!activityReference && !idOnly) throw error;
          unreadable = true;
          continue;
        }
        // A name is not a valid id: fall through to the name lookup below.
        ids = [];
      }
      const own = module === "Contacts" ? accountId : undefined;
      const add = (matches: readonly RecordData[]) =>
        candidates.push(
          ...matches.map((record) => ({
            ...{ module, id: record.id },
            ofAccount: own !== undefined && accountOf(record) === own,
          })),
        );
      if (ids.length) {
        add(ids);
        continue;
      }
      if (idOnly) continue;
      // A target module this deployment does not hold (for example Products) has no records.
      const metadata = await definitionOf(records, module).metadata.catch((error: unknown) => {
        if (isAppError(error) && error.code === "not_found") return undefined;
        throw error;
      });
      const name = metadata && nameFieldOf(metadata);
      if (name) {
        try {
          add(await byName(records, metadata, name.apiName, raw, locale, own));
        } catch (error) {
          if (!activityReference || !isAppError(error) || error.code !== "forbidden") throw error;
          unreadable = true;
        }
      }
    }
    if (candidates.length > 1 && candidates.some((candidate) => candidate.ofAccount))
      candidates = candidates.filter((candidate) => candidate.ofAccount);
    if (candidates.length !== 1)
      throw new RowError(
        candidates.length ? "multiple_matches" : unreadable ? "permission_denied" : "not_found",
        field.apiName,
      );
    const [found] = candidates;
    return found ? { module: found.module, id: found.id } : null;
  }
  return raw;
}
/** An explicit ID wins. Otherwise a code, unique field or name must identify one record. */
async function dependentReference(
  records: RecordService,
  field: FieldDefinition,
  raw: string,
  locale: TransferLocale,
  idOnly = false,
): Promise<RecordData> {
  const module = field.lookup?.module;
  if (!module) throw new RowError("not_found", field.apiName);
  try {
    const byId = await matching(records, module, "id", raw).catch((error: unknown) => {
      if (isAppError(error) && error.code === "validation") return [];
      throw error;
    });
    if (byId[0]) return byId[0];
    if (idOnly) throw new RowError("not_found", field.apiName);
    const metadata = await definitionOf(records, module).metadata;
    const name = nameFieldOf(metadata);
    const candidates = new Map<string, RecordData>();
    for (const key of metadata.fields) {
      if (
        !key.views.view ||
        key.masked ||
        !(key === name || key.unique || (module === "Products" && key.apiName === "Product_Code"))
      )
        continue;
      const value = isNumeric(key) ? Number(raw) : raw;
      if (typeof value === "number" && !Number.isFinite(value)) continue;
      for (const found of await matching(records, module, key.apiName, value))
        candidates.set(found.id, found);
    }
    if (!candidates.size && name?.views.view && !name.masked)
      for (const found of await fuzzyByName(records, metadata, name.apiName, raw, locale))
        candidates.set(found.id, found);
    if (candidates.size > 1) throw new RowError("multiple_matches", field.apiName);
    const found = candidates.keys().next().value;
    if (found) return await records.get(module, found);
  } catch (error) {
    if (
      !isAppError(error) ||
      !["not_found", "forbidden", "permission_denied", "field_forbidden"].includes(error.code)
    )
      throw error;
  }
  throw new RowError("not_found", field.apiName);
}

function importTaxes(raw: string, taxes: readonly TaxDefinition[], field: string): TaxDefinition[] {
  const selected = new Map<string, TaxDefinition>();
  for (const value of raw
    .split(";")
    .map((one) => one.trim())
    .filter(Boolean)) {
    const rate = /^(.*?)\s*-\s*([+-]?\d+(?:[.,]\d+)?)\s*%$/.exec(value);
    const exact = taxes.find(({ name }) => foldCase(name) === foldCase(value));
    const tax =
      exact ?? taxes.find(({ name }) => foldCase(name) === foldCase(rate?.[1]?.trim() ?? ""));
    if (!tax) throw new RowError("tax_not_found", field, { value });
    if (!exact && Number(rate?.[2]?.replace(",", ".")) !== tax.percentage)
      throw new RowError("tax_rate_mismatch", field, { value, systemRate: tax.percentage });
    selected.set(tax.name, tax);
  }
  return [...selected.values()];
}

function matchText(row: readonly string[], settings: ImportSettings, field: string | null) {
  const mapped = settings.mapping.find((entry) => entry.field === field);
  const cell = mapped ? row[mapped.column] : undefined;
  return (
    cell ||
    mapped?.replaceEmptyWith ||
    settings.defaults.find((item) => item.field === field)?.value ||
    ""
  );
}

function matchInput(
  upload: Upload,
  field: FieldDefinition | undefined,
  column: FieldMapping | undefined,
  index: number,
  key: string,
  numberFormat: FormatOptions,
) {
  if (!key || !field || !isNumeric(field)) return key;
  const cell =
    column && upload.rows[index]?.[column.column]
      ? {
          kind: upload.kinds?.[index]?.[column.column] ?? TEXT_CELL,
          ...(column.format ? { format: column.format } : {}),
        }
      : undefined;
  return numberCell(field, key, readCell(field, key, cell, numberFormat).numbers);
}

/** Snapshot record IDs for mappings that join on the existing record itself. */
export async function dependentParentIds(
  records: RecordService,
  main: Upload,
  settings: ImportSettings,
  metadata: ModuleMetadata,
  matchField: string | null,
  numberFormat: FormatOptions,
): Promise<(string | null)[]> {
  if (settings.mode !== "update" || !matchField)
    throw new ValidationError({
      dependents: [errorText("chooseImportParent", "Choose the parent columns.")],
    });
  const column = settings.mapping.find((entry) => entry.field === matchField);
  const field = metadata.fields.find((field) => field.apiName === matchField);
  const ids: (string | null)[] = [];
  const turn = turnTaker();
  for (const [index, row] of main.rows.entries()) {
    const wait = turn();
    if (wait) await wait;
    const key = matchText(row, settings, matchField);
    let found: readonly RecordData[] = [];
    try {
      if (key)
        found = await matching(
          records,
          main.module,
          matchField,
          matchInput(main, field, column, index, key, numberFormat),
        );
    } catch (error) {
      if (!(error instanceof RowError)) throw error;
    }
    ids.push(found.length === 1 ? (found[0]?.id ?? null) : null);
  }
  return ids;
}

/** Records by their exact name, else by a similar one; those of the account before all others. */
async function byName(
  records: RecordService,
  metadata: ModuleMetadata,
  nameField: string,
  raw: string,
  locale: TransferLocale,
  accountId?: string,
): Promise<readonly RecordData[]> {
  const module = metadata.apiName;
  const account = accountId ? visible(metadata, ACCOUNT) && accountId : undefined;
  const similar = (accountId?: string) =>
    fuzzyByName(records, metadata, nameField, raw, locale, accountId);
  if (account) {
    const own = await matching(records, module, nameField, raw, account);
    if (own.length) return own;
    const ownSimilar = await similar(account);
    if (ownSimilar.length) return ownSimilar;
  }
  const found = await matching(records, module, nameField, raw);
  return found.length ? found : similar();
}
const visible = (metadata: ModuleMetadata, name: string) =>
  metadata.fields.some((field) => field.apiName === name && !isClosed(field));

type NameIndex = Map<string, RecordData[]>;
/** By the module, whose records have one field for their name. */
const nameIndexes = new WeakMap<RecordService, Map<string, { field: string; names: NameIndex }>>();
const bareName = ({ fields }: RecordData, nameField: string) => {
  const value = fields[nameField];
  return typeof value === "string"
    ? normalizeKey(withoutSalutation(value, nameParts(fields)))
    : undefined;
};
function indexName(names: NameIndex, nameField: string, record: RecordData) {
  const name = bareName(record, nameField);
  if (name === undefined) return;
  const same = names.get(name);
  if (same) same.push(record);
  else names.set(name, [record]);
}
/** A record this import wrote is found by its name like those that were there before. */
function indexWritten(records: RecordService, module: string, record: RecordData) {
  const index = nameIndexes.get(records)?.get(module);
  if (index) indexName(index.names, index.field, record);
}
/**
 * Name match ignoring case, diacritics, spacing and the salutation. What a record's salutation is
 * its own fields tell; a typed name is first taken whole, for its first word may be a name. With
 * an account only its people are looked at.
 */
async function fuzzyByName(
  records: RecordService,
  metadata: ModuleMetadata,
  nameField: string,
  raw: string,
  locale: TransferLocale,
  accountId?: string,
): Promise<readonly RecordData[]> {
  const module = metadata.apiName;
  if (!normalizeKey(raw)) return [];
  // One read of all names of the module per import run; they are compared locally.
  const perService = nameIndexes.get(records) ?? new Map();
  nameIndexes.set(records, perService);
  let index: NameIndex | undefined = perService.get(module)?.names;
  if (!index) {
    index = new Map();
    const parts = Object.values(NAME_PART_FIELDS);
    const shown = metadata.fields.filter(({ apiName }) => parts.some((part) => part === apiName));
    const view = await definitionOf(records, module).view;
    for (let page = 1; ; page++) {
      const result = await records.list(module, {
        viewId: view.id,
        page,
        perPage: WHOLE_READ_PAGE_SIZE,
        fields: [
          ...new Set([
            nameField,
            ...shown.map(({ apiName }) => apiName),
            ...(visible(metadata, ACCOUNT) ? [ACCOUNT] : []),
          ]),
        ],
      });
      for (const record of result.records) indexName(index, nameField, record);
      if (!result.moreRecords || !result.records.length) break;
    }
    perService.set(module, { field: nameField, names: index });
  }
  const salutation = metadata.fields.find(
    ({ apiName }) => apiName === NAME_PART_FIELDS.salutation && apiName !== nameField,
  );
  const names = [normalizeKey(raw)];
  if (salutation)
    names.push(
      normalizeKey(
        untitled(raw, salutation, (option) => locale.optionLabels(module, salutation, option)),
      ),
    );
  // The names were read once; since then somebody may have deleted, renamed or moved a record.
  for (const name of new Set(names)) {
    const known = index.get(name) ?? [];
    const there = new Map<string, RecordData>();
    if (accountId) {
      // Who is with the account now is asked by each of the few ways the name is written.
      const written = new Set(known.map(({ fields }) => String(fields[nameField])));
      for (const value of written)
        for (const record of await matching(records, module, nameField, value, accountId))
          if (bareName(record, nameField) === name) there.set(record.id, record);
    } else
      for (const { id } of known) {
        if (there.size === 2) break;
        try {
          const record = await records.get(module, id);
          if (bareName(record, nameField) === name) there.set(id, record);
        } catch (error) {
          if (!isAppError(error) || error.code !== "not_found") throw error;
        }
      }
    if (there.size) return [...there.values()];
  }
  return [];
}
function dependentReader(module: TransferModule, plan: DependentPlan) {
  const definitions = new Map(
    dependentColumns(module, plan.field)
      .filter(writable)
      .map((column) => [column.apiName, column]),
  );
  return {
    plan,
    idColumn: plan.settings.mapping.find(({ field }) => field === "id")?.column,
    productColumn: isProductList(module, plan.field) ? definitions.get("Product_Name") : undefined,
    columns: plan.settings.mapping.flatMap((entry) => {
      const definition = entry.field === null ? undefined : definitions.get(entry.field);
      return definition
        ? [
            {
              ...entry,
              definition,
              idOnly: isDottedIdHeader(plan.upload.headers[entry.column] ?? ""),
              numbers: isNumeric(definition) ? new Map<string, number>() : undefined,
            },
          ]
        : [];
    }),
  };
}

async function attachDependentRows({
  readers,
  index,
  target,
  values,
  records,
  actors,
  numberFormat,
  timeZone,
  locale,
  module,
  ignoreEmptyOnUpdate,
  taxes,
  lineLookups,
}: {
  readers: ReturnType<typeof dependentReader>[];
  index: number;
  target: RecordData | undefined;
  values: Record<string, FieldValue>;
  records: RecordService;
  actors: readonly Actor[];
  numberFormat: FormatOptions;
  timeZone: string;
  locale: TransferLocale;
  module: TransferModule;
  ignoreEmptyOnUpdate: boolean;
  taxes: readonly TaxDefinition[];
  lineLookups: Map<string, RecordData>;
}) {
  const locations = new Map<string, { upload: Upload; rows: Map<number, number>; first: number }>();
  const importLineTaxRows: number[] = [];
  for (const { plan, columns, idColumn, productColumn } of readers) {
    const { field, groups } = plan;
    const sourceRows = groups.get(index);
    if (!sourceRows?.length) {
      if (!target && productColumn !== undefined)
        throw new RowError("missing_dependent_rows", field.apiName);
      continue;
    }
    if (plan.parentIds && target?.id !== plan.parentIds[index])
      throw new RowError("parent_not_found", field.apiName, {
        fileName: plan.upload.fileName,
        row: lineOf(plan.upload, sourceRows[0] ?? 0),
      });
    const productList = productColumn !== undefined;
    const existing = target ? subformRows(target.fields[field.apiName]) : [];
    const lines: SubformRow[] = [...existing];
    const positions =
      idColumn === undefined
        ? undefined
        : new Map(existing.map((row, position) => [row.id, position]));
    const fixed =
      field.subform?.type === "fixed"
        ? new Set(field.subform.rows?.map(({ id }) => id))
        : undefined;
    const incoming = new Set<string>();
    const rows = new Map<number, number>();
    const first = lineOf(plan.upload, sourceRows[0] ?? 0);
    locations.set(field.apiName, { upload: plan.upload, rows, first });
    for (const sourceIndex of sourceRows) {
      const sourceRow = plan.upload.rows[sourceIndex] ?? [];
      const rowNumber = lineOf(plan.upload, sourceIndex);
      try {
        if (!field.views[target ? "edit" : "create"])
          throw new RowError("permission_denied", field.apiName);
        const id =
          idColumn === undefined || (!target && !fixed) ? "" : (sourceRow[idColumn] ?? "").trim();
        const position = id ? positions?.get(id) : undefined;
        if ((id && position === undefined && !fixed?.has(id)) || (!id && fixed))
          throw new RowError("line_id_not_found", "id");
        if (id && incoming.has(id)) throw new RowError("duplicate_line_id", "id");
        if (id) incoming.add(id);
        const cells: SubformRow = position === undefined ? {} : { ...lines[position] };
        if (id) cells.id = id;
        let selectedProduct: RecordData | undefined;
        let amountDiscount = false;
        let percentDiscount = false;
        let explicitTax = false;
        for (const { column, definition, format, replaceEmptyWith, numbers, idOnly } of columns) {
          const actual = sourceRow[column] ?? "";
          const raw = (actual || replaceEmptyWith || "").trim();
          if (!raw && position !== undefined && ignoreEmptyOnUpdate) continue;
          if (productList && definition.apiName === "Line_Tax") {
            cells.Line_Tax = importTaxes(raw, taxes, "Line_Tax").map(({ name }) => ({ name }));
            explicitTax = true;
          } else if (raw && definition.dataType === "lookup") {
            const key = `${definition.lookup?.module}\u0000${idOnly}\u0000${raw}`;
            const found =
              lineLookups.get(key) ??
              (await dependentReference(records, definition, raw, locale, idOnly));
            lineLookups.set(key, found);
            if (productList && definition.apiName === "Product_Name") selectedProduct = found;
            cells[definition.apiName] = { module: definition.lookup?.module ?? "", id: found.id };
          } else {
            const kind = plan.upload.kinds?.[sourceIndex]?.[column] ?? TEXT_CELL;
            const read = () =>
              readCell(
                definition,
                raw,
                actual ? { kind, ...(format ? { format } : {}) } : undefined,
                numberFormat,
              );
            let value: FieldValue;
            if (raw && numbers) {
              const key = `${actual ? kind : "replacement"}:${raw}`;
              const known = numbers.get(key);
              if (known !== undefined) value = known;
              else {
                const source = read();
                const text = definition.percent ? source.text.replace(/^%|%$/, "") : source.text;
                value = numberCell(definition, text, source.numbers);
                // Repeated quantities and prices need one parse. Distinct values stay bounded.
                if (numbers.size < 256) numbers.set(key, value);
              }
            } else {
              const source = read();
              value = await convert(
                definition,
                source.text,
                records,
                actors,
                { idOnly, locale },
                (option) => locale.optionLabels(module, definition, option),
                timeZone,
                source.numbers,
              );
            }
            cells[definition.apiName] = value;
            if (definition.apiName === "Discount") amountDiscount = value !== null;
            if (definition.apiName === "Discount_Percentage") percentDiscount = value !== null;
          }
        }
        if (productColumn) {
          const product = cells.Product_Name;
          if (
            !product ||
            typeof product !== "object" ||
            !("id" in product) ||
            typeof product.id !== "string"
          )
            throw new RowError("required_missing", "Product_Name");
          cells.Quantity ??= 1;
          if (cells.List_Price == null) {
            const current =
              selectedProduct ??
              (await dependentReference(records, productColumn, product.id, locale));
            if (
              !Object.hasOwn(current.fields, "Unit_Price") ||
              (current.fields.Unit_Price !== null && typeof current.fields.Unit_Price !== "number")
            )
              throw new RowError("permission_denied", "List_Price");
            cells.List_Price = current.fields.Unit_Price ?? 0;
          }
          if (percentDiscount) cells.Discount = null;
          else if (amountDiscount) cells.Discount_Percentage = null;
          if (explicitTax) importLineTaxRows.push(position ?? lines.length);
        } else if (isBlankRow(cells)) {
          throw new RowError("invalid_value", field.apiName);
        }
        rows.set(position ?? lines.length, rowNumber);
        if (position === undefined) lines.push(cells);
        else lines[position] = cells;
      } catch (error) {
        if (!(error instanceof RowError)) throw error;
        throw new RowError(error.code, error.field, {
          ...error.details,
          fileName: plan.upload.fileName,
          row: rowNumber,
        });
      }
    }
    values[field.apiName] = lines;
  }
  return { locations, importLineTaxRows };
}

/** How far an import got: everything about the rows before `next`. */
export interface ImportProgress {
  next: number;
  counts: ImportJob["counts"];
  rows: ImportJob["rows"];
  createdIds: string[];
}
/** The run of one import, in one part or in several. */
export interface ImportRun {
  /** Takes rows until none is left (true) or `pause` answers true after one of them. */
  take(pause: () => boolean): Promise<boolean>;
  /** The rows taken since the last call stay, whatever happens to the next part. */
  keep(): void;
  /** Forgets the rows taken since `keep`: they were not stored, or another process wrote first. */
  reset(): void;
  progress(): ImportProgress;
  /** Says in the job how the run ended. */
  finish(): { createdIds: string[]; refused?: RefusedRows };
}
export async function startImport(
  ctx: OrgContext,
  records: RecordService,
  deps: TransferDependencies,
  upload: Upload,
  settings: ImportSettings,
  metadata: ModuleMetadata,
  matchField: string | null,
  job: ImportJob,
  locale: TransferLocale = englishLocale,
  from?: ImportProgress,
  plans: readonly DependentPlan[] = [],
): Promise<ImportRun> {
  const actors = await deps.listActors(ctx);
  const auditNames = settings.mapping.some(({ field }) => field && ACTOR_FIELDS.has(field))
    ? await deps.userNames?.(ctx)
    : undefined;
  const auditActors = auditNames
    ? [...new Map([...auditNames, ...actors.map(({ id, name }) => [id, name] as const)])].map(
        ([id, name]) => ({ id, name }),
      )
    : actors;
  const timeZone = (await deps.timeZone?.(ctx)) ?? DEFAULT_ORGANIZATION_TIME_ZONE;
  const calendar = await deps.thresholdCalendar?.(ctx);
  const numberFormat = (await deps.numberFormat?.(ctx)) ?? PLAIN_NUMBERS;
  const byName = new Map(metadata.fields.map((field) => [field.apiName, field]));
  const autoNumberFields = new Set(
    metadata.fields.filter(isAddedAutoNumber).map(({ apiName }) => apiName),
  );
  const matchColumn = settings.mapping.find(({ field }) => field === matchField);
  const idFields = new Set(
    settings.mapping.flatMap(({ field, column }) =>
      field && isDottedIdHeader(upload.headers[column] ?? "") ? [field] : [],
    ),
  );
  const productList = documentItemsField(upload.module);
  const hasProductFile = plans.some(({ field }) => field.apiName === productList);
  const readers = plans.map((plan) => dependentReader(upload.module, plan));
  let taxes = organisationTaxes;
  /** A value that does not fit may be dropped when its field is optional and not the match key. */
  const droppable = (name: string) => {
    const field = byName.get(name);
    return !!field && !field.required && name !== matchField;
  };
  const addresses = emailField(metadata.fields);
  const addressOf = (row: readonly string[]) =>
    settings.mapping
      .flatMap(({ field, column }) => (field && field === addresses ? [row[column] ?? ""] : []))
      .join("")
      .trim()
      .toLowerCase();
  let erased: ReadonlySet<string> | undefined;
  const createdIds: string[] = [];
  const refused: RefusedRows["rows"] = [];
  let room = REFUSED_CHARACTERS;
  /** Rows there was no room for. */
  let missing = 0;
  // The reasons of the last time make room for the new ones, unless somebody uses the column.
  const reasons = upload.headers.length - 1;
  const width =
    hasReasons(upload) &&
    !settings.mapping.some(({ column, field }) => column === reasons && field !== null)
      ? reasons
      : upload.headers.length;
  /** Keeps a row that was not taken, as long as all of them together are of a reasonable size. */
  const refuse = (index: number, row: readonly string[]) => {
    const cells = row.slice(0, width);
    const typed = upload.kinds?.[index]?.subarray(0, width);
    const kinds = typed?.some((kind) => kind !== TEXT_CELL) ? [...typed] : undefined;
    room -= cells.reduce((sum, text) => sum + text.length + (kinds ? 6 : 4), 0);
    if (room < 0) missing++;
    else refused.push({ row: lineOf(upload, index), cells, ...(kinds && { kinds }) });
  };
  /** What a row says about the mapped fields, before anything is read out of it. */
  const textsOf = (row: readonly string[]) => {
    const raw: Record<string, string> = Object.create(null);
    for (const { field, column, replaceEmptyWith } of settings.mapping)
      if (field !== null)
        raw[field] = row[column] || (autoNumberFields.has(field) ? "" : replaceEmptyWith || "");
    for (const item of settings.defaults) if (!raw[item.field]) raw[item.field] = item.value;
    // A lead an activity is about is its person here; the source names it as the related record.
    const relatedPerson =
      RELATED_ACTIVITIES.has(upload.module) &&
      normalizeKey(raw.$se_module ?? "") === "leads" &&
      !raw.Who_Id
        ? raw.What_Id
        : undefined;
    if (relatedPerson) {
      raw.Who_Id = relatedPerson;
      raw.What_Id = "";
    }
    const key = matchField === null ? "" : (raw[matchField] ?? "");
    return {
      raw,
      key,
      canonical: matchField === "id" ? key : foldCase(key),
      relatedAsPerson: Boolean(relatedPerson),
    };
  };
  const used = new Set<string>();
  /** The keys that were added to `used` since `keep`. */
  let fresh: string[] = [];
  const use = ({ key, canonical }: { key: string; canonical: string }) => {
    if (!key || used.has(canonical)) return;
    used.add(canonical);
    fresh.push(canonical);
  };
  const referenceCache = new Map<string, { resolved: FieldValue } | { failure: RowError }>();
  // The related record is read first: it tells apart several contacts of the same name.
  const lineLookups = new Map<string, RecordData>();
  const fieldOrder = [...metadata.fields].sort(
    (a, b) => Number(b.apiName === "What_Id") - Number(a.apiName === "What_Id"),
  );
  // Other requests are served between the rows; none of them sees or changes this unit.
  const turn = turnTaker();
  /** Actions allowed in this turn: whoever loses the right meanwhile is stopped at the next. */
  const allowed = new Set<string>();
  const takeHistory = async (
    raw: Record<string, string>,
    cells: Record<string, SourceCell | undefined>,
  ) => {
    const history = metadata.picklistHistory;
    if (!history || !records.writeImportedHistory)
      throw new ForbiddenError(undefined, "permission_denied");
    const parentId = raw[history.parentField]?.trim();
    if (!parentId) throw new RowError("required_missing", history.parentField);
    const values: Record<string, FieldValue> = {};
    for (const field of metadata.fields) {
      const name = field.apiName;
      const rawValue = raw[name];
      if (name === history.parentField || rawValue === undefined) continue;
      const source = readCell(field, rawValue, cells[name], numberFormat);
      const value = source.text.trim();
      if (!value && field.required) throw new RowError("required_missing", name);
      if (!value || (field.dataType === "picklist" && ["-None-", "-Yok-"].includes(value))) {
        values[name] = null;
      } else if (name === "Modified_By") {
        values[name] = actorId(name, value, auditActors, idFields.has(name));
      } else if (TIME_FIELDS.has(name)) {
        const instant = parseSourceTime(value, timeZone);
        if (!instant) throw new RowError("invalid_value", name);
        values[name] = instant;
      } else if ([HISTORY_DAYS, HISTORY_HOURS, "Stage_Duration_Calendar_Days"].includes(name)) {
        const duration = numberCell(field, value, source.numbers);
        if (duration < 0 || (name !== HISTORY_HOURS && !Number.isInteger(duration)))
          throw new RowError("invalid_value", name);
        values[name] = duration;
      } else if (field.dataType === "picklist") {
        values[name] =
          matchPicklistOption(field.picklist ?? [], value, (option) =>
            locale.optionLabels(upload.module, field, option),
          )?.storedValue ?? value;
      } else {
        values[name] = await convert(
          field,
          value,
          records,
          actors,
          { idOnly: idFields.has(name), locale },
          (option) => locale.optionLabels(upload.module, field, option),
          timeZone,
          source.numbers,
        );
      }
    }
    try {
      return await records.writeImportedHistory(upload.module, job.id, parentId, values);
    } catch (error) {
      if (isAppError(error) && error.messageKey === "picklistHistoryChanged")
        throw new RowError("history_changed", history.parentField);
      throw error;
    }
  };
  const takeRow = async (index: number, row: readonly string[]) => {
    const wait = turn();
    if (wait) {
      await wait;
      allowed.clear();
      lineLookups.clear();
    }
    try {
      if (erased?.has(addressOf(row))) {
        job.counts.skipped++;
        job.rows.push({ row: lineOf(upload, index), outcome: "skipped", code: "person_erased" });
        return;
      }
      const texts = textsOf(row);
      const { raw, key, canonical, relatedAsPerson } = texts;
      const cells: Record<string, SourceCell | undefined> = Object.create(null);
      for (const { field, column, format } of settings.mapping) {
        // What was typed in the wizard is written as the person writes it.
        if (field !== null && row[column])
          cells[field] = {
            kind: upload.kinds?.[index]?.[column] ?? TEXT_CELL,
            ...(format ? { format } : {}),
          };
      }
      if (metadata.picklistHistory) {
        if (!allowed.has("create")) {
          await deps.authorize(ctx, upload.module, "create");
          allowed.add("create");
        }
        createdIds.push(await takeHistory(raw, cells));
        job.counts.created++;
        return;
      }
      if (key && used.has(canonical)) {
        job.counts.skipped++;
        job.rows.push({
          row: lineOf(upload, index),
          outcome: "skipped",
          code: "duplicate_in_file",
          ...(matchField ? { field: matchField } : {}),
        });
        refuse(index, row);
        return;
      }
      if (!key && settings.mode !== "add")
        throw new RowError("required_missing", matchField ?? undefined);
      const keyField = matchField ? byName.get(matchField) : undefined;
      const wanted = matchInput(upload, keyField, matchColumn, index, key, numberFormat);
      const matches =
        key && matchField ? await matching(records, upload.module, matchField, wanted) : [];
      if (matches.length > 1) throw new RowError("multiple_matches", matchField ?? undefined);
      if (matches.length && settings.mode === "add") {
        job.counts.skipped++;
        job.rows.push({
          row: lineOf(upload, index),
          outcome: "skipped",
          code: "already_exists",
          ...(matchField ? { field: matchField } : {}),
        });
        refuse(index, row);
        use(texts);
        return;
      }
      if (!matches.length && settings.mode === "update")
        throw new RowError("not_found", matchField ?? undefined);
      const target = matches[0];
      const action = target ? "update" : "create";
      if (!allowed.has(action)) {
        await deps.authorize(ctx, upload.module, action);
        allowed.add(action);
      }
      const values: Record<string, FieldValue> = Object.create(null);
      const warnings: Omit<ImportRowResult, "row" | "outcome">[] = [];
      /** Links that an earlier row found, with the way to look for them again. */
      const known = new Map<
        string,
        () => Promise<{ resolved: FieldValue } | { failure: RowError }>
      >();
      let sourceLocked: true | undefined;
      const sourceImages = new Set<string>();
      let optOutMode: RecordWriteOptions["optOutMode"];
      const sourceTimes: NonNullable<RecordWriteOptions["sourceTimes"]> = {};
      const sourceActors: NonNullable<RecordWriteOptions["sourceActors"]> = {};
      const sourceAutoNumbers: Record<string, string> = Object.create(null);
      // An all-day event is stored on its day, whatever zone the file was written in.
      const allDay =
        upload.module === "Events" &&
        ["true", "yes", "evet", "1"].includes(normalizeKey(raw.All_day ?? ""));
      for (const field of fieldOrder) {
        // The identifier is a matching key, never a writable record field.
        if (field.apiName === "id" || field.apiName === "$se_module") continue;
        const value = raw[field.apiName];
        if (value === undefined || (target && settings.ignoreEmptyOnUpdate && value === ""))
          continue;
        if (field.apiName === LOCK_FIELD) {
          if (!target && value.trim() && coerceBoolean(field, value)) sourceLocked = true;
          continue;
        }
        if (isImageField(field)) {
          const id = value.trim();
          if (!id) continue;
          if (target) {
            warnings.push({ field: field.apiName, code: "image_not_imported" });
          } else {
            sourceImages.add(field.apiName);
            const valid = isRecordFileId(id);
            values[field.apiName] = valid ? [{ id }] : null;
            if (!valid) warnings.push({ field: field.apiName, code: "image_not_imported" });
          }
          continue;
        }
        if (TIME_FIELDS.has(field.apiName)) {
          // Created Time stays fixed on updates, but it can date an activity's parent touch.
          if (
            value === "" ||
            (target &&
              field.apiName === "Created_Time" &&
              !RELATED_ACTIVITIES.has(upload.module) &&
              upload.module !== "Notes")
          )
            continue;
          const { format } = cells[field.apiName] ?? {};
          const time = format ? readDate(value, format as DateOrder) : value;
          const instant = time && parseSourceTime(time, timeZone);
          if (!instant) warnings.push({ field: field.apiName, code: "value_cleared" });
          else if (field.apiName === "Created_Time") sourceTimes.createdTime = instant;
          else if (field.apiName === "Modified_Time") sourceTimes.modifiedTime = instant;
          else sourceTimes.lastActivityTime = instant;
          continue;
        }
        const idOnly = idFields.has(
          relatedAsPerson && field.apiName === "Who_Id" ? "What_Id" : field.apiName,
        );
        if (ACTOR_FIELDS.has(field.apiName)) {
          const text = value.trim();
          if (!text || (target && field.apiName === "Created_By")) continue;
          try {
            const actor = actorId(field.apiName, text, auditActors, idOnly);
            if (field.apiName === "Created_By") sourceActors.createdBy = actor;
            else sourceActors.modifiedBy = actor;
          } catch (error) {
            if (!(error instanceof RowError)) throw error;
            warnings.push({ field: field.apiName, code: "actor_defaulted" });
          }
          continue;
        }
        if (autoNumberFields.has(field.apiName)) {
          const number = value.trim().slice(0, field.maxLength);
          if (!target && number) sourceAutoNumbers[field.apiName] = number;
          continue;
        }
        if (!field.views[target ? "edit" : "create"]) {
          // An empty cell (our own export carries such columns) has nothing to refuse.
          if (value === "") continue;
          throw new RowError("permission_denied", field.apiName);
        }
        // The mask of an own export: a column of dates could not even read it as one.
        if (target && field.masked && looksMasked(field.masked.type as MaskedType, value)) continue;
        const reminder = reminderAt(field, upload.module, value, raw.Call_Start_Time, timeZone);
        if (reminder !== undefined) {
          values[field.apiName] = reminder;
          continue;
        }
        try {
          const hint =
            field.apiName === parentField(upload.module) ||
            (field.apiName === "Who_Id" && normalizeKey(raw.$se_module ?? "") === "leads")
              ? raw.$se_module || undefined
              : undefined;
          const parent = values.What_Id;
          const parentId =
            RELATED_ACTIVITIES.has(upload.module) &&
            field.apiName === "Who_Id" &&
            parent &&
            typeof parent === "object" &&
            "id" in parent &&
            parent.module === "Accounts"
              ? String(parent.id)
              : undefined;
          const source = readCell(field, value, cells[field.apiName], numberFormat);
          if (upload.module === "Products" && field.apiName === "Tax") {
            values.Tax = importTaxes(value, taxes, field.apiName).map(({ name }) => name);
            continue;
          }
          if (
            field.apiName === "Unsubscribed_Mode" &&
            ["Leads", "Contacts"].includes(upload.module)
          ) {
            const entered = source.text.trim();
            const option =
              matchPicklistOption(field.picklist ?? [], entered, (item) =>
                locale.optionLabels(upload.module, field, item),
              )?.storedValue ?? (/^\S+ Campaigns$/i.test(entered) ? "Campaigns" : undefined);
            if (
              option === "Campaigns" ||
              option === "Consent form" ||
              option === "Manual" ||
              option === "Unsubscribe link"
            )
              optOutMode = option;
            else if (entered) throw new RowError("invalid_value", field.apiName);
            continue;
          }
          const convertValue = () =>
            convert(
              field,
              source.text,
              records,
              actors,
              {
                activityReference:
                  field.apiName === parentField(upload.module) ||
                  (RELATED_ACTIVITIES.has(upload.module) && field.apiName === "Who_Id"),
                moduleHint: hint,
                idOnly,
                accountId: parentId,
                locale,
              },
              (option) => locale.optionLabels(upload.module, field, option),
              allDay && ["Start_DateTime", "End_DateTime"].includes(field.apiName)
                ? "UTC"
                : timeZone,
              source.numbers,
            );
          if ((isReference(field) && field.dataType !== "ownerlookup") || field.picklist) {
            // The same record or option is named on many rows: resolve each of them once per run.
            const cacheKey = `${field.apiName}\u0000${hint ?? ""}\u0000${parentId ?? ""}\u0000${idOnly}\u0000${value}`;
            const lookUp = async () => {
              const found = await convertValue().then(
                (resolved) => ({ resolved }),
                (error: unknown) => {
                  if (error instanceof RowError) return { failure: error };
                  throw error;
                },
              );
              referenceCache.set(cacheKey, found);
              return found;
            };
            let outcome = referenceCache.get(cacheKey);
            if (outcome && isReference(field)) known.set(field.apiName, lookUp);
            outcome ??= await lookUp();
            if ("failure" in outcome) throw outcome.failure;
            values[field.apiName] = outcome.resolved;
          } else values[field.apiName] = await convertValue();
        } catch (error) {
          if (
            !(error instanceof RowError) ||
            error.code === "number_too_large" ||
            !droppable(field.apiName)
          )
            throw error;
          if (field.apiName === "Owner" && error.code !== "invalid_value") {
            // An owner that cannot be resolved becomes the importing user on new records.
            if (!target) values[field.apiName] = ctx.userId;
            warnings.push({ field: field.apiName, code: "owner_defaulted" });
          } else if (isReference(field) && error.code !== "invalid_value") {
            warnings.push({ field: field.apiName, code: error.code });
          } else if (error.code === "tax_not_found" || error.code === "tax_rate_mismatch") {
            // A record that is there keeps its tax: the update could not be undone.
            if (error.code === "tax_rate_mismatch" && !target) values[field.apiName] = [];
            warnings.push({ field: field.apiName, code: error.code, ...error.details });
          } else if (error.code === "invalid_value") {
            warnings.push({ field: field.apiName, code: "value_cleared" });
          } else throw error;
        }
      }
      const dependent = readers.length
        ? await attachDependentRows({
            readers,
            index,
            target,
            values,
            records,
            actors,
            numberFormat,
            timeZone,
            locale,
            module: upload.module,
            ignoreEmptyOnUpdate: settings.ignoreEmptyOnUpdate,
            taxes,
            lineLookups,
          })
        : undefined;
      // Without a product file, only new empty documents suppress the header adjustment.
      if (productList && !hasProductFile && !target) delete values.Adjustment;
      const allowEmptyLines = Boolean(productList) || upload.module === "Price_Books";
      if (optOutMode && !raw.Email_Opt_Out?.trim()) values.Email_Opt_Out = true;
      const writeOptions: RecordWriteOptions = {
        ...(sourceLocked || (target && settings.mode === "both") ? { importJobId: job.id } : {}),
        ...(sourceLocked ? { sourceLocked } : {}),
        ...(dependent?.locations.size ? { importIdOnly: true } : {}),
        ...(allowEmptyLines ? { allowEmptyLines: true } : {}),
        ...(settings.expectedRevision === undefined
          ? {}
          : { expectedRevision: settings.expectedRevision }),
        ...(Object.keys(sourceTimes).length ? { sourceTimes } : {}),
        ...(sourceActors.createdBy || sourceActors.modifiedBy ? { sourceActors } : {}),
        ...(sourceImages.size ? { sourceImages: [...sourceImages] } : {}),
        ...(Object.keys(sourceAutoNumbers).length
          ? {
              sourceAutoNumbers: {
                values: sourceAutoNumbers,
                onDuplicate: (field) => warnings.push({ field, code: "auto_number_replaced" }),
              },
            }
          : {}),
        ...(dependent?.importLineTaxRows.length
          ? { importLineTaxRows: dependent.importLineTaxRows }
          : {}),
        ...(optOutMode ? { optOutMode } : {}),
      };
      const options = Object.keys(writeOptions).length ? writeOptions : undefined;
      const assigned =
        !target && settings.assignmentRuleId
          ? await deps.assignOwner?.(ctx, upload.module, settings.assignmentRuleId, values)
          : null;
      if (assigned) values.Owner = assigned.userId;
      // An import is never held back by an assignment threshold, but its result says so.
      const permit =
        target || !calendar
          ? undefined
          : await records.assignmentPermit?.(
              upload.module,
              typeof values.Owner === "string" ? values.Owner : ctx.userId,
              calendar,
            );
      if (permit?.allow === false) warnings.push({ field: "Owner", code: "threshold_exceeded" });
      let result: Awaited<ReturnType<RecordService["create"]>>;
      for (let attempt = 0; ; attempt++) {
        try {
          result = target
            ? await records.update(upload.module, target.id, values, options)
            : await records.create(upload.module, values, options);
          break;
        } catch (error) {
          // The record layer rejected some optional values: import without them.
          const bad = error instanceof ValidationError ? Object.keys(error.fieldErrors) : [];
          if (error instanceof ValidationError) {
            const tooLarge = bad.find((name) =>
              error.fieldErrorTexts?.[name]?.some((text) => text?.key === "numberTooLarge"),
            );
            if (tooLarge) {
              await assigned?.release();
              throw new RowError("number_too_large", tooLarge);
            }
          }
          for (const name of bad) {
            const indexed = /^(.+?)\[(\d+)\](?:\.(.+))?$/.exec(name);
            const location = dependent?.locations.get(indexed?.[1] ?? name);
            if (!location) continue;
            await assigned?.release();
            throw new RowError(
              error instanceof ValidationError && error.reason === "mandatory"
                ? "required_missing"
                : "invalid_value",
              indexed?.[3] ?? name,
              {
                fileName: location.upload.fileName,
                row: location.rows.get(Number(indexed?.[2])) ?? location.first,
              },
            );
          }
          // Between two parts somebody may have deleted or merged a record that was found before.
          let again = false;
          for (const name of bad) {
            const outcome = await known.get(name)?.();
            known.delete(name);
            if (!outcome || !("resolved" in outcome)) continue;
            values[name] = outcome.resolved;
            again = true;
          }
          if (again) continue;
          if (
            !(error instanceof ValidationError) ||
            error.reason === "mandatory" ||
            error.duplicateField !== undefined ||
            // A rule refuses the whole row: without the value the record might say something else.
            error.reason === "rule" ||
            attempt >= 5 ||
            !bad.length ||
            !bad.every((name) => name in values && (sourceImages.has(name) || droppable(name)))
          ) {
            await assigned?.release();
            throw error;
          }
          for (const name of bad) {
            if (sourceImages.has(name)) {
              values[name] = null;
              warnings.push({ field: name, code: "image_not_imported" });
            } else {
              delete values[name];
              warnings.push({ field: name, code: "value_cleared" });
            }
          }
        }
      }
      for (const warning of warnings) {
        job.counts.warnings = (job.counts.warnings ?? 0) + 1;
        job.rows.push({
          row: lineOf(upload, index),
          outcome: "warning",
          ...warning,
        });
      }
      if (target) job.counts.updated++;
      else {
        job.counts.created++;
        if (productList && !hasProductFile)
          job.counts.createdWithoutLines = (job.counts.createdWithoutLines ?? 0) + 1;
        createdIds.push(result.id);
      }
      indexWritten(records, upload.module, result);
      use(texts);
    } catch (error) {
      if (!(error instanceof RowError) && !isAppError(error)) throw error;
      const duplicateField =
        error instanceof ConflictError
          ? error.field
          : error instanceof ValidationError
            ? error.duplicateField
            : undefined;
      const field =
        error instanceof RowError
          ? error.field
          : error instanceof ValidationError
            ? Object.keys(error.fieldErrors)[0]
            : duplicateField;
      const code =
        error instanceof RowError
          ? error.code
          : error instanceof ValidationError
            ? error.reason === "mandatory"
              ? "required_missing"
              : error.duplicateField
                ? "already_exists"
                : error.reason === "rule"
                  ? "validation_rule"
                  : "invalid_value"
            : ["forbidden", "permission_denied", "field_forbidden"].includes(error.code)
              ? "permission_denied"
              : isRestricted(error)
                ? "processing_stopped"
                : error.code === "not_found"
                  ? "not_found"
                  : error.code === "conflict"
                    ? "already_exists"
                    : error.code === "schema_stale"
                      ? "schema_stale"
                      : error.code === "record_locked" ||
                          error.code === "record_locked_for_approval"
                        ? error.code
                        : "invalid_value";
      const details = error instanceof RowError ? error.details : undefined;
      const duplicate = duplicateField ? byName.get(duplicateField) : undefined;
      const shownField = duplicateField
        ? duplicate?.views.view
          ? duplicateField
          : undefined
        : field;
      job.counts.errors++;
      job.rows.push({
        row: lineOf(upload, index),
        outcome: "error",
        code,
        ...(shownField ? { field: shownField } : {}),
        ...(duplicate?.views.view
          ? { fieldLabel: locale.fieldLabel(upload.module, duplicate) }
          : {}),
        ...(code === "validation_rule" ? { message: (error as Error).message } : {}),
        ...(details?.fileName ? { parentRow: lineOf(upload, index) } : {}),
        ...details,
      });
      refuse(index, row);
    }
  };
  let next = 0;
  if (!from) {
    if (productList && !hasProductFile && settings.mode !== "update")
      job.counts.createdWithoutLines = 0;
    for (const { orphans } of plans) {
      job.counts.errors += orphans.length;
      for (const orphan of orphans) job.rows.push(orphan);
    }
  }
  if (from) {
    next = from.next;
    job.counts = { ...from.counts };
    job.rows = [...from.rows];
    append(createdIds, from.createdIds);
    // What is not stored follows from the rows and their outcomes.
    const outcomes = new Map(
      job.rows.flatMap((row) =>
        row.outcome === "warning" || (row.fileName && row.parentRow === undefined)
          ? []
          : [[row.parentRow ?? row.row, row] as const],
      ),
    );
    for (const [index, row] of upload.rows.slice(0, next).entries()) {
      const outcome = outcomes.get(lineOf(upload, index));
      if (outcome?.code === "person_erased") continue;
      if (outcome) refuse(index, row);
      if (outcome?.outcome !== "error") use(textsOf(row));
    }
  }
  const snapshot = () => ({
    next,
    room,
    missing,
    counts: { ...job.counts },
    rows: job.rows.length,
    created: createdIds.length,
    refused: refused.length,
  });
  let kept = snapshot();
  let taken = false;
  fresh = [];
  return {
    async take(pause) {
      taken = true;
      allowed.clear();
      definitions.delete(records);
      lineLookups.clear();
      // Between two parts somebody may have changed what a name stands for.
      referenceCache.clear();
      if (hasProductFile || upload.module === "Products")
        taxes = (await records.listTaxes?.()) ?? organisationTaxes;
      // Asked for each part: somebody may be erased between two of them.
      erased = addresses
        ? await deps.erasedAddresses?.(ctx, [...new Set(upload.rows.slice(next).map(addressOf))])
        : undefined;
      while (next < upload.rows.length) {
        await takeRow(next, upload.rows[next] ?? []);
        next++;
        if (next < upload.rows.length && pause()) return false;
      }
      return true;
    },
    keep() {
      kept = snapshot();
      taken = false;
      fresh = [];
    },
    reset() {
      if (!taken) return;
      taken = false;
      ({ next, room, missing } = kept);
      job.counts = { ...kept.counts };
      job.rows.length = kept.rows;
      createdIds.length = kept.created;
      refused.length = kept.refused;
      for (const key of fresh) used.delete(key);
      fresh = [];
      // Records that were found may have come from the rows that are gone.
      referenceCache.clear();
      nameIndexes.delete(records);
    },
    progress: () => ({
      next,
      counts: { ...job.counts },
      rows: [...job.rows],
      createdIds: [...createdIds],
    }),
    finish() {
      const successes = job.counts.created + job.counts.updated;
      job.status = !successes
        ? "failed"
        : job.counts.errors || job.counts.skipped || job.counts.warnings
          ? "completed_with_errors"
          : "completed";
      job.undoable = createdIds.length > 0;
      return {
        createdIds,
        ...(refused.length || missing
          ? {
              refused: {
                headers: upload.headers.slice(0, width),
                rows: refused,
                ...(missing ? { missing } : {}),
              },
            }
          : {}),
      };
    },
  };
}
/** All rows at once. */
export async function importRows(
  ...args: Parameters<typeof startImport>
): Promise<ReturnType<ImportRun["finish"]>> {
  const run = await startImport(...args);
  await run.take(() => false);
  return run.finish();
}
