import type { FieldDefinition, FieldValue, RecordData, RecordInput } from "../contract";
import { isRestrictedId, RESTRICTED_ID, RESTRICTED_NAME, RESTRICTED_PREFIX } from "../restricted";

type Ref = { module: string; id: string };
type Hidden = (module: string, id: string) => boolean;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Fields that can hold a reference. Everything else is opaque data and is left alone. */
export function referenceFieldNames(fields: readonly FieldDefinition[]): ReadonlySet<string> {
  return new Set(
    fields
      .filter(
        (field) =>
          field.dataType === "lookup" ||
          field.dataType === "multi_module_lookup" ||
          field.dataType === "subform" ||
          field.apiName === "Participants",
      )
      .map((field) => field.apiName),
  );
}

/** Participant entries (meetings) name a Lead or Contact without the lookup shape. */
const PARTICIPANT_MODULE: Readonly<Record<string, string>> = { lead: "Leads", contact: "Contacts" };

function targetOf(value: unknown): Ref | undefined {
  if (!isObject(value) || typeof value.id !== "string") return undefined;
  const module =
    typeof value.module === "string" ? value.module : PARTICIPANT_MODULE[String(value.type ?? "")];
  return module ? { module, id: value.id } : undefined;
}

/**
 * Masks every reference (lookups, line-item rows, participants) to a record `hidden` reports.
 * The marker carries nothing about the target; inside a list it only names the row's position.
 * `hidden` is an in-memory check, so a page of records costs no extra reads.
 */
export function maskRestrictedRefs(
  record: RecordData,
  names: ReadonlySet<string>,
  hidden: Hidden,
): RecordData {
  const mask = (value: unknown, row?: number): unknown => {
    if (Array.isArray(value)) {
      const next = value.map((item, index) => mask(item, index));
      return next.some((item, index) => item !== value[index]) ? next : value;
    }
    if (!isObject(value)) return value;
    const ref = targetOf(value);
    if (ref && hidden(ref.module, ref.id)) {
      const id = row === undefined ? RESTRICTED_ID : `${RESTRICTED_PREFIX}${row}`;
      return typeof value.module === "string"
        ? { module: ref.module, id, name: RESTRICTED_NAME }
        : { type: value.type, id, name: RESTRICTED_NAME, email: null };
    }
    let changed = false;
    const entries = Object.entries(value).map(([name, item]) => {
      const next = mask(item, row);
      changed ||= next !== item;
      return [name, next] as const;
    });
    return changed ? Object.fromEntries(entries) : value;
  };
  let changed = false;
  const fields = Object.fromEntries(
    Object.entries(record.fields).map(([name, value]) => {
      const next = names.has(name) ? mask(value) : value;
      changed ||= next !== value;
      return [name, next] as const;
    }),
  ) as RecordData["fields"];
  return changed ? { ...record, fields } : record;
}

/**
 * Resolves markers against one source record: the record being updated, or the one being
 * cloned. A marker only ever means "what this field of the source holds". Anything it cannot
 * stand for is left in place and fails like any unknown id.
 *
 * On update an unchanged single lookup is dropped from the input. `kept` names the fields whose
 * value was taken from the source.
 */
export function restoreRestrictedRefs(
  input: RecordInput,
  names: ReadonlySet<string>,
  source: Readonly<Record<string, FieldValue>>,
  hidden: Hidden,
  mode: "update" | "clone",
): { input: RecordInput; kept: ReadonlySet<string> } {
  const kept = new Set<string>();
  const secret = (value: unknown) => {
    const ref = targetOf(value);
    return ref !== undefined && hidden(ref.module, ref.id);
  };
  const marked = (value: unknown): value is Record<string, unknown> =>
    isObject(value) && isRestrictedId(value.id);
  const slot = (value: Record<string, unknown>) =>
    Number((value.id as string).slice(RESTRICTED_PREFIX.length));

  const restoreList = (items: readonly unknown[], before: unknown): unknown => {
    const rows: readonly unknown[] = Array.isArray(before) ? before : [];
    return items.map((item) => {
      if (marked(item)) {
        const stored = rows[slot(item)];
        return secret(stored) ? stored : item;
      }
      if (!isObject(item)) return item;
      return Object.fromEntries(
        Object.entries(item).map(([name, value]) => {
          if (!marked(value)) return [name, value];
          const row = rows[slot(value)];
          // An update must address the same row; a clone's rows are new and carry no id.
          const same =
            isObject(row) && (item.id === row.id || (mode === "clone" && item.id === undefined));
          return [name, same && secret(row[name]) ? row[name] : value];
        }),
      );
    });
  };

  const entries: [string, unknown][] = [];
  for (const [name, value] of Object.entries(input)) {
    if (!names.has(name)) entries.push([name, value]);
    else if (Array.isArray(value)) entries.push([name, restoreList(value, source[name])]);
    else if (marked(value) && value.id === RESTRICTED_ID && secret(source[name])) {
      kept.add(name);
      if (mode === "clone") entries.push([name, source[name]]);
    } else entries.push([name, value]);
  }
  return { input: Object.fromEntries(entries) as RecordInput, kept };
}
