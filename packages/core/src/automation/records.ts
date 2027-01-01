import { LAST_ACTIVITY_TIME } from "../activity-automation/record-activity";
import {
  DOTTED_DAY_FIRST_FORMAT,
  formatDate,
  formatDateTime,
  formatNumber,
  formatOptionsFromOrganization,
  isRecordDay,
  isRecordInstant,
} from "../format";
import type {
  FieldDefinition,
  FieldValue,
  ListQuery,
  ListView,
  ModuleMetadata,
  RecordData,
  RecordInput,
  RecordWriteOptions,
} from "../records/contract";
import { fileNames, isFileField } from "../records/files";
import { shownRows, subformRows } from "../records/subform";
import type { TagService } from "../records/tags";
import { holdsRows, rowKey } from "../records/write-conflict";
import type { RecordWriteObserver } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";

/** The part of the record service rules use, as the system and under the approval lock. */
export interface RuleRecords {
  getModule(module: string): Promise<ModuleMetadata>;
  get(module: string, id: string): Promise<RecordData>;
  create(module: string, input: RecordInput, options?: RecordWriteOptions): Promise<RecordData>;
  update(
    module: string,
    id: string,
    input: RecordInput,
    options?: RecordWriteOptions,
  ): Promise<RecordData>;
  listViews(module: string): Promise<readonly ListView[]>;
  list(
    module: string,
    query: ListQuery,
  ): Promise<{ records: readonly RecordData[]; moreRecords: boolean }>;
  readonly tags: Pick<TagService, "listTags" | "createTag" | "addTags">;
}

/**
 * Record access for one rule: its writes name the rule in the record's timeline and report to
 * `observer`, which continues the chain of rules.
 */
export type RuleRecordsFactory = (
  ctx: OrgContext,
  rule: {
    name: string;
    observer: RecordWriteObserver;
    /** Approval processes whose decision led to this rule; they must not start again. */
    decided: readonly string[];
    approval?: { requestId: string; module: string; id: string };
  } | null,
) => RuleRecords & {
  /** Throws while an open approval locks the record, whoever triggered the rule. */
  assertUnlocked(module: string, id: string): Promise<void>;
};

/** Changes nobody made on purpose; they never count as an edit. */
const BOOKKEEPING = new Set(["Modified_Time", "Modified_By", LAST_ACTIVITY_TIME, "Tag"]);

const LINK_KEYS = new Set(["module", "id", "name"]);
/** A link to a record, not a row that happens to have a column named `module`. */
const isReference = (value: unknown): value is { module: string; id: string } =>
  typeof value === "object" &&
  value !== null &&
  "module" in value &&
  "id" in value &&
  Object.keys(value).every((key) => LINK_KEYS.has(key));
const comparable = (value: unknown): unknown => {
  if (value === undefined || value === null || value === "") return null;
  // A stored reference and the same reference read back differ only in the name.
  if (Array.isArray(value))
    return value.map((item) => (isReference(item) ? [item.module, item.id] : item));
  if (typeof value === "object" && "id" in value) return String((value as { id: unknown }).id);
  return value;
};

export const sameFieldValue = (a: unknown, b: unknown): boolean => {
  const [left, right] = [comparable(a), comparable(b)];
  return left === right || JSON.stringify(left) === JSON.stringify(right);
};

/** Whether a record that was read holds a value already; a checkbox that is cleared is unticked. */
export const holdsValue = (held: unknown, wanted: unknown): boolean =>
  sameFieldValue(held, wanted) || (held === false && wanted === null);
/** Whether writing the values would change the record that was read. */
export const wouldChange = (record: RecordData, values: RecordInput): boolean =>
  Object.entries(values).some(([name, value]) => !holdsValue(record.fields[name], value));

/**
 * Whether the rows say the same of what people enter in them, in whatever order. What the rows
 * work out does not count, nor the ids they are given: only a fixed row is known by its own.
 */
const sameRows = (field: FieldDefinition, a: unknown, b: unknown): boolean => {
  const fixed = field.subform?.type === "fixed";
  // Nothing stored and the empty rows that a fixed subform shows for it are the same.
  const keys = (value: unknown) =>
    (fixed ? shownRows(field, value as FieldValue | undefined) : subformRows(value))
      .map((row) => `${fixed ? row.id : ""} ${rowKey(field, row)}`)
      .sort();
  return sameFieldValue(keys(a), keys(b));
};

/** The fields a write changed; empty when somebody saved without changing anything. */
export function changedFields(
  definitions: readonly FieldDefinition[],
  before: Readonly<Record<string, FieldValue>>,
  after: Readonly<Record<string, FieldValue>>,
): Set<string> {
  return new Set(
    definitions
      .filter(
        (field) =>
          !BOOKKEEPING.has(field.apiName) &&
          // A value nobody enters says nothing of a change when the event has none from before.
          (field.apiName in before || !field.readOnly) &&
          (holdsRows(field) || field.dataType === "subform"
            ? !field.readOnly && !sameRows(field, before[field.apiName], after[field.apiName])
            : !sameFieldValue(before[field.apiName], after[field.apiName])),
      )
      .map((field) => field.apiName),
  );
}

/** Puts field values into a text as the organization writes them: `Call ${Last_Name}`. */
export function mergeFields(
  text: string,
  fields: Readonly<Record<string, FieldValue>>,
  timeZone: string,
  definitions: readonly FieldDefinition[] = [],
  people: ReadonlyMap<string, string> = new Map(),
): string {
  const format = { ...formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT), timeZone };
  return text.replace(/\$\{([\w.]+)\}/g, (_whole, name: string) => {
    const value = fields[name];
    if (value === null || value === undefined) return "";
    const field = definitions.find(({ apiName }) => apiName === name);
    const shown = (item: unknown) =>
      field?.picklist?.find((option) => option.storedValue === item)?.displayValue ?? String(item);
    if (field && isFileField(field)) return fileNames(value);
    if (Array.isArray(value)) return field?.picklist ? value.map(shown).join(", ") : "";
    if (field?.picklist) return shown(value);
    if (field?.dataType === "ownerlookup") return people.get(String(value)) ?? "";
    if (typeof value === "object")
      return "name" in value ? String((value as { name?: unknown }).name ?? "") : "";
    if (typeof value === "number") return formatNumber(value, format);
    if (typeof value === "string" && isRecordDay(value)) return formatDate(value, format);
    if (typeof value === "string" && isRecordInstant(value)) return formatDateTime(value, format);
    return String(value);
  });
}
