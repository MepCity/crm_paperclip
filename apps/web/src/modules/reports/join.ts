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
type Match = readonly [index: number, record: RecordData];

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
  report: Pick<ReportInput, "module" | "criteria" | "quickViewId">,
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
  }
  for (const { relation } of parts)
    if (relation.type !== "child") wanted.get(relation.from ?? null)?.add(relation.link);
  if (ownFields.has("All_day")) wanted.get(null)?.add("All_day");
  for (const path of [...paths, ...conditions.flatMap(criteriaFields)]) {
    const { relation, field } = splitPath(path);
    wanted.get(relation)?.add(field);
  }
  const [primary, ...related] = await Promise.all([
    service.readAll(report.module, {
      fields: [...(wanted.get(null) ?? [])],
      ...(own ? { filters: own } : {}),
      ...(report.quickViewId ? { viewId: report.quickViewId } : {}),
      ...first,
    }),
    ...parts.map(({ key, relation }) =>
      relation.type === "subform"
        ? []
        : service.readAll(relation.module, { fields: [...(wanted.get(key) ?? [])] }),
    ),
  ]);
  const place = new Map(parts.map(({ key }, index) => [key, index + 1]));
  const anchors = parts.map(({ relation }) => (relation.from ? place.get(relation.from) : 0));
  const lookup = ({ relation }: JoinPart, index: number) => {
    if (relation.type === "subform")
      return (record: RecordData) =>
        subformRows(record.fields[relation.link]).map((fields, index) => ({
          id: JSON.stringify([record.id, fields.id ?? index]),
          fields,
        }));
    const found = new Map<string, RecordData[]>();
    const links = REPORT_JOIN_LINKS[relation.module] ?? [];
    const anchor = anchors[index] ?? 0;
    const source = parts[anchor - 1]?.relation.module ?? report.module;
    for (const record of related[index] ?? []) {
      const id =
        relation.type === "parent" ? record.id : idOf(record.fields[relation.link], source);
      if (id === null || links.some((name) => isRestricted(record.fields[name]))) continue;
      const list = found.get(id);
      if (list) list.push(record);
      else found.set(id, [record]);
    }
    return (record: RecordData): readonly RecordData[] => {
      const id =
        relation.type === "parent"
          ? idOf(record.fields[relation.link], relation.module)
          : record.id;
      return (id !== null && found.get(id)) || [];
    };
  };
  const branches = new Map<
    number,
    { index: number; include: ReportRelation["include"]; lookup: ReturnType<typeof lookup> }[]
  >();
  for (const [index, part] of parts.entries()) {
    const anchor = anchors[index];
    if (anchor === undefined || anchor > index) return { rows: [], tooMany: false };
    const children = branches.get(anchor) ?? [];
    children.push({
      index: index + 1,
      include: part.relation.include,
      lookup: lookup(part, index),
    });
    branches.set(anchor, children);
  }
  // Each edge applies its own inclusion after its branch has matched. An inclusive edge keeps
  // its source when every candidate was removed by an exclusive edge further down.
  const expand = (source: RecordData, anchor: number): Match[][] | null => {
    let combinations: Match[][] = [[]];
    for (const branch of branches.get(anchor) ?? []) {
      const candidates: Match[][] = [];
      for (const record of branch.lookup(source)) {
        const descendants = expand(record, branch.index);
        if (!descendants || candidates.length + descendants.length > MAX_JOINED_ROWS) return null;
        for (const suffix of descendants) candidates.push([[branch.index, record], ...suffix]);
      }
      if (!candidates.length) {
        if (branch.include === "matching") return [];
        continue;
      }
      if (combinations.length * candidates.length > MAX_JOINED_ROWS) return null;
      combinations = combinations.flatMap((prefix) =>
        candidates.map((suffix) => [...prefix, ...suffix]),
      );
    }
    return combinations;
  };
  const holds = (row: Row, criteria: Criteria): boolean => {
    if ("group" in criteria)
      return criteria.groupOperator === "and"
        ? criteria.group.every((child) => holds(row, child))
        : criteria.group.some((child) => holds(row, child));
    const { relation, field } = splitPath(criteria.field);
    const index = relation === null ? 0 : (place.get(relation) ?? 0);
    return matches(
      row[index] ?? NOTHING,
      { ...criteria, field },
      runtime,
      parts[index - 1]?.fields ?? ownFields,
    );
  };
  const rows: Row[] = [];
  for (const record of primary) {
    const combinations = expand(record, 0);
    if (!combinations) return { rows: [], tooMany: true };
    for (const selection of combinations) {
      const row = Array<RecordData | null>(parts.length + 1).fill(null);
      row[0] = record;
      for (const [index, match] of selection) row[index] = match;
      if (conditions.every((condition) => holds(row, condition))) rows.push(row);
    }
    if (rows.length > MAX_JOINED_ROWS) return { rows: [], tooMany: true };
  }
  return { rows, tooMany: false };
}

/** One flat record per row, with the related values under their paths. */
export function flatRows(
  rows: readonly Row[],
  parts: readonly JoinPart[],
  paths: readonly string[],
): { records: RecordData[]; identities: WeakMap<RecordData, Row> } {
  const identities = new WeakMap<RecordData, Row>();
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
  const records = rows.map((row) => {
    const shown = row.map(days);
    const fields: Record<string, FieldValue> = {};
    for (const { path, field, index } of places) fields[path] = shown[index]?.fields[field] ?? null;
    const record = { id: (row[0] as RecordData).id, fields };
    identities.set(record, row);
    return record;
  });
  return { records, identities };
}

/** Whether a number of one record stands on several rows, so that adding detail rows would count it repeatedly. */
export function repeatsNumbers(
  rows: readonly Row[],
  parts: readonly JoinPart[],
  paths: readonly string[],
): boolean {
  return paths.some((path) => {
    const { relation, field } = splitPath(path);
    const index = parts.findIndex((part) => part.key === relation) + 1;
    const seen = new Set<string>();
    return rows.some((row) => {
      const record = row[index];
      if (!record || (record.fields[field] ?? null) === null) return false;
      if (seen.has(record.id)) return true;
      seen.add(record.id);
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
