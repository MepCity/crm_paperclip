import type { ReportInput } from "@crm/core/definitions";
import {
  criteriaFields,
  REPORT_JOIN_LINKS,
  type ReportRelation,
  relationFields,
  relationKey,
  splitPath,
} from "@crm/core/definitions/report-relations";
import type { Criteria, FieldDefinition, FieldValue, RecordData } from "@crm/core/records";
import { subformRows } from "@crm/core/records";
import { isAllDayValue } from "@crm/core/records/activities";
import { type CriteriaRuntime, matches } from "@crm/core/records/criteria";
import { isRestrictedId } from "@crm/core/records/restricted";
import type { ReportSource } from "./record-port";

/** More rows than this answer no question; two large children can multiply to any number. */
export const MAX_JOINED_ROWS = 250_000;

export interface JoinPart {
  relation: ReportRelation;
  key: string;
  /** Fields of the related module this person may see, by their own names. */
  fields: ReadonlyMap<string, FieldDefinition>;
}
/** The record of the report's module, then one per relation; null: no related record. */
type Row = readonly (RecordData | null)[];

const NOTHING: RecordData = { id: "", fields: {} };
const idOf = (value: FieldValue | undefined, module: string): string | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { id, module: target } = value as { id?: unknown; module?: unknown };
  return typeof id === "string" && target === module ? id : null;
};
const isRestricted = (value: FieldValue | undefined) =>
  typeof value === "object" && value !== null && "id" in value && isRestrictedId(value.id);

/** An all-day event has a day and no clock: its value travels as that day. */
export function withPlainDays(record: RecordData): RecordData {
  const days = Object.entries(record.fields).filter(
    ([name, value]) => typeof value === "string" && isAllDayValue(record, name),
  );
  if (!days.length) return record;
  const plain = Object.fromEntries(days.map(([name, value]) => [name, String(value).slice(0, 10)]));
  return { ...record, fields: { ...record.fields, ...plain } };
}

/** Conditions on the report's own module are answered by the record service, the rest per row. */
export function splitCriteria(criteria: Criteria | null): {
  own: Criteria | null;
  rows: Criteria[];
} {
  if (!criteria) return { own: null, rows: [] };
  const parts =
    "group" in criteria && criteria.groupOperator === "and" ? criteria.group : [criteria];
  const isOwn = (part: Criteria) =>
    criteriaFields(part).every((path) => splitPath(path).relation === null);
  const own = parts.filter(isOwn);
  if (own.length === parts.length) return { own: criteria, rows: [] };
  return {
    own: own.length ? { groupOperator: "and", group: own } : null,
    rows: parts.filter((part) => !isOwn(part)),
  };
}

/**
 * One row per combination of a record and its related records. Every module is read through the
 * record service, so a record or link this person may not see is absent here, exactly as if it
 * did not exist.
 */
export async function readJoinedRows(
  service: ReportSource,
  report: Pick<ReportInput, "module" | "criteria">,
  parts: readonly JoinPart[],
  ownFields: ReadonlyMap<string, FieldDefinition>,
  /** Paths the result needs, besides those of the conditions. */
  paths: readonly string[],
  runtime: CriteriaRuntime,
  /** The first records of the report's module only; nobody may be dropped then. */
  first: { limit?: number } = {},
): Promise<{ rows: Row[]; tooMany: boolean }> {
  const { own, rows: conditions } = splitCriteria(report.criteria);
  const wanted = new Map<string | null, Set<string>>([[null, new Set()]]);
  for (const { key, relation, fields } of parts) {
    const names = new Set([
      ...(relation.type === "child" ? [relation.link] : []),
      ...(REPORT_JOIN_LINKS[relation.module] ?? []).filter((name) => fields.has(name)),
    ]);
    wanted.set(key, names);
    if (fields.has("All_day")) names.add("All_day");
    if (relation.type !== "child") wanted.get(null)?.add(relation.link);
  }
  if (ownFields.has("All_day")) wanted.get(null)?.add("All_day");
  for (const path of [...paths, ...conditions.flatMap(criteriaFields)]) {
    const { relation, field } = splitPath(path);
    wanted.get(relation)?.add(field);
  }
  const [primary, ...related] = await Promise.all([
    service.readAll(report.module, {
      fields: [...(wanted.get(null) ?? [])],
      ...(own ? { filters: own } : {}),
      ...first,
    }),
    ...parts.map(({ key, relation }) =>
      relation.type === "subform"
        ? []
        : service.readAll(relation.module, { fields: [...(wanted.get(key) ?? [])] }),
    ),
  ]);
  const lookups = parts.map(({ relation }, index) => {
    if (relation.type === "subform")
      return (record: RecordData): readonly (RecordData | null)[] => {
        const rows = subformRows(record.fields[relation.link]);
        if (!rows.length) return relation.include === "all" ? [null] : [];
        return rows.map((fields) => ({ id: record.id, fields }));
      };
    const found = new Map<string, RecordData[]>();
    const links = REPORT_JOIN_LINKS[relation.module] ?? [];
    for (const record of related[index] ?? []) {
      const id =
        relation.type === "parent" ? record.id : idOf(record.fields[relation.link], report.module);
      if (id === null || links.some((name) => isRestricted(record.fields[name]))) continue;
      const list = found.get(id);
      if (list) list.push(record);
      else found.set(id, [record]);
    }
    return (record: RecordData): readonly (RecordData | null)[] => {
      const id =
        relation.type === "parent"
          ? idOf(record.fields[relation.link], relation.module)
          : record.id;
      return (id !== null && found.get(id)) || (relation.include === "all" ? [null] : []);
    };
  });
  const place = new Map(parts.map(({ key }, index) => [key, index]));
  const holds = (row: Row, criteria: Criteria): boolean => {
    if ("group" in criteria)
      return criteria.groupOperator === "and"
        ? criteria.group.every((child) => holds(row, child))
        : criteria.group.some((child) => holds(row, child));
    const { relation, field } = splitPath(criteria.field);
    const index = relation === null ? -1 : (place.get(relation) ?? -1);
    return matches(
      row[index + 1] ?? NOTHING,
      { ...criteria, field },
      runtime,
      parts[index]?.fields ?? ownFields,
    );
  };
  const rows: Row[] = [];
  for (const record of primary) {
    let combinations: Row[] = [[record]];
    for (const find of lookups) {
      const next = find(record);
      if (combinations.length * next.length > MAX_JOINED_ROWS) return { rows: [], tooMany: true };
      const [only] = next;
      combinations =
        next.length === 1
          ? combinations.map((row) => [...row, only ?? null])
          : combinations.flatMap((row) => next.map((item) => [...row, item]));
    }
    for (const row of combinations)
      if (conditions.every((condition) => holds(row, condition))) rows.push(row);
    if (rows.length > MAX_JOINED_ROWS) return { rows: [], tooMany: true };
  }
  return { rows, tooMany: false };
}

/** One flat record per row, with the related values under their paths. */
export function flatRows(
  rows: readonly Row[],
  parts: readonly JoinPart[],
  paths: readonly string[],
): RecordData[] {
  const places = paths.map((path) => {
    const { relation, field } = splitPath(path);
    return { path, field, index: parts.findIndex((part) => part.key === relation) + 1 };
  });
  const plain = new Map<RecordData, RecordData>();
  const days = (record: RecordData | null | undefined) => {
    if (record?.fields.All_day !== true) return record;
    const known = plain.get(record) ?? withPlainDays(record);
    plain.set(record, known);
    return known;
  };
  return rows.map((row) => {
    const shown = row.map(days);
    const fields: Record<string, FieldValue> = {};
    for (const { path, field, index } of places) fields[path] = shown[index]?.fields[field] ?? null;
    return { id: (row[0] as RecordData).id, fields };
  });
}

/** Whether a number of one record stands on several rows, so that a sum holds it repeatedly. */
export function repeatsNumbers(
  rows: readonly Row[],
  parts: readonly JoinPart[],
  paths: readonly string[],
): boolean {
  return paths.some((path) => {
    const { relation, field } = splitPath(path);
    const index = parts.findIndex((part) => part.key === relation) + 1;
    const seen = new Set<RecordData>();
    return rows.some((row) => {
      const record = row[index];
      if (!record || (record.fields[field] ?? null) === null) return false;
      if (seen.has(record)) return true;
      seen.add(record);
      return false;
    });
  });
}

export const joinPart = (
  relation: ReportRelation,
  fields: readonly FieldDefinition[],
): JoinPart => ({
  relation,
  key: relationKey(relation),
  fields: new Map(relationFields(relation, fields).map((field) => [field.apiName, field])),
});
