import type { FieldDefinition, FieldValue, RecordData, RecordInput } from "../contract";
import { isRestrictedId, RESTRICTED_ID, RESTRICTED_PREFIX } from "../restricted";

type Ref = { module: string; id: string };
/** Whether the caller must not see that `field` points at this record. */
type Hidden = (module: string, id: string, field: string) => boolean;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Fields that can hold a reference. Everything else is opaque data and is left alone. */
export function referenceFieldNames(fields: readonly FieldDefinition[]): ReadonlySet<string> {
  const known = referenceNames.get(fields);
  if (known) return known;
  const names = new Set(
    fields
      .filter(
        (field) =>
          field.dataType === "lookup" ||
          field.dataType === "multi_module_lookup" ||
          field.dataType === "multiselectlookup" ||
          field.dataType === "subform" ||
          field.apiName === "Participants",
      )
      .map((field) => field.apiName),
  );
  referenceNames.set(fields, names);
  return names;
}
/** Asked for every record of a list; a changed definition is a new list of fields. */
const referenceNames = new WeakMap<readonly FieldDefinition[], ReadonlySet<string>>();

/** Participant entries (meetings) name a Lead or Contact without the lookup shape. */
const PARTICIPANT_MODULE: Readonly<Record<string, string>> = { lead: "Leads", contact: "Contacts" };

/** No record ever has this id. */
const MISSING_ID = "0";

/**
 * A raw id of a record the writer cannot read is replaced by one that does not exist, so every
 * later check answers exactly as it does for a missing record.
 */
export function concealHiddenRefs(
  input: RecordInput,
  names: ReadonlySet<string>,
  hidden: Hidden,
): RecordInput {
  const conceal = (value: unknown, field: string): unknown => {
    if (Array.isArray(value)) return value.map((item) => conceal(item, field));
    if (!isObject(value)) return value;
    const ref = targetOf(value);
    if (ref && !isRestrictedId(ref.id) && hidden(ref.module, ref.id, field))
      return { ...value, id: MISSING_ID };
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, conceal(item, field)]),
    );
  };
  return Object.fromEntries(
    Object.entries(input).map(([name, value]) => [
      name,
      names.has(name) ? conceal(value, name) : value,
    ]),
  ) as RecordInput;
}

function targetOf(value: unknown): Ref | undefined {
  if (!isObject(value) || typeof value.id !== "string") return undefined;
  const module =
    typeof value.module === "string" ? value.module : PARTICIPANT_MODULE[String(value.type ?? "")];
  return module ? { module, id: value.id } : undefined;
}

/** What a reader is shown of the references in a value. */
export interface RefMask {
  hidden: Hidden;
  /** What a hidden record is called. */
  label: string;
  /** The name of a record whose kept name tells this reader too much. */
  renamed?: (module: string, id: string) => string | undefined;
}
/**
 * Masks every reference (lookups, line-item rows, participants) to a record `hidden` reports, and
 * renames the others. The marker carries nothing about the target; inside a list it only names the
 * row's position.
 */
export function maskRefs({ hidden, label, renamed }: RefMask) {
  const mask = (value: unknown, field: string, row?: number): unknown => {
    if (Array.isArray(value)) {
      const next = value.map((item, index) => mask(item, field, index));
      return next.some((item, index) => item !== value[index]) ? next : value;
    }
    if (!isObject(value)) return value;
    const ref = targetOf(value);
    if (ref && hidden(ref.module, ref.id, field)) {
      const id = row === undefined ? RESTRICTED_ID : `${RESTRICTED_PREFIX}${row}`;
      return typeof value.module === "string"
        ? { module: ref.module, id, name: label }
        : { type: value.type, id, name: label, email: null };
    }
    const name = ref && renamed?.(ref.module, ref.id);
    if (name !== undefined) return { ...value, name };
    let changed = false;
    const entries = Object.entries(value).map(([name, item]) => {
      const next = mask(item, field, row);
      changed ||= next !== item;
      return [name, next] as const;
    });
    return changed ? Object.fromEntries(entries) : value;
  };
  return (value: FieldValue, field: string) => mask(value, field) as FieldValue;
}

/** The record with its references as `maskRefs` shows them; a page costs no extra reads. */
export function maskRestrictedRefs(
  record: RecordData,
  names: ReadonlySet<string>,
  rules: RefMask,
): RecordData {
  const mask = maskRefs(rules);
  let fields: Record<string, FieldValue> | undefined;
  for (const name of names) {
    if (!Object.hasOwn(record.fields, name)) continue;
    const value = record.fields[name] as FieldValue;
    const next = mask(value, name);
    if (next === value) continue;
    fields ??= { ...record.fields };
    fields[name] = next;
  }
  return fields ? { ...record, fields } : record;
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
  const secret = (value: unknown, field: string) => {
    const ref = targetOf(value);
    return ref !== undefined && hidden(ref.module, ref.id, field);
  };
  const marked = (value: unknown): value is Record<string, unknown> =>
    isObject(value) && isRestrictedId(value.id);
  const slot = (value: Record<string, unknown>) =>
    Number((value.id as string).slice(RESTRICTED_PREFIX.length));

  const restoreList = (field: string, items: readonly unknown[], before: unknown): unknown => {
    const rows: readonly unknown[] = Array.isArray(before) ? before : [];
    // Each marker stands for one stored row and is accepted once.
    const used = new Set<string>();
    const once = (key: string) => !used.has(key) && used.add(key);
    return items.map((item) => {
      if (marked(item)) {
        const stored = rows[slot(item)];
        return secret(stored, field) && once(String(slot(item))) ? stored : item;
      }
      if (!isObject(item)) return item;
      return Object.fromEntries(
        Object.entries(item).map(([name, value]) => {
          if (!marked(value)) return [name, value];
          const row = rows[slot(value)];
          // An update must address the same row; a clone's rows are new and carry no id.
          const same =
            isObject(row) && (item.id === row.id || (mode === "clone" && item.id === undefined));
          const restored = same && secret(row[name], field) && once(`${slot(value)}.${name}`);
          return [name, restored ? row[name] : value];
        }),
      );
    });
  };

  const entries: [string, unknown][] = [];
  for (const [name, value] of Object.entries(input)) {
    if (!names.has(name)) entries.push([name, value]);
    else if (Array.isArray(value)) entries.push([name, restoreList(name, value, source[name])]);
    else if (marked(value) && value.id === RESTRICTED_ID && secret(source[name], name)) {
      kept.add(name);
      if (mode === "clone") entries.push([name, source[name]]);
    } else entries.push([name, value]);
  }
  return { input: Object.fromEntries(entries) as RecordInput, kept };
}
