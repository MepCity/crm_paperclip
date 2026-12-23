import { type Compare, parseQuery, type Query, quoted, type Value } from "@crm/core/queries/model";

/** What a query asks of one field in the form. */
export const FORM_TESTS = [
  "=",
  "!=",
  "contains",
  "starts",
  "ends",
  "<",
  "<=",
  ">",
  ">=",
  "is null",
  "is not null",
] as const;
export type FormTest = (typeof FORM_TESTS)[number];
/** Kinds of fields the form tells apart; the server knows the rest. */
export type FormKind = "text" | "number" | "date" | "boolean" | "other";
export interface FormField {
  apiName: string;
  label: string;
  kind: FormKind;
}
export interface FormCondition {
  field: string;
  test: FormTest;
  /** As typed; `{{name}}` is asked for at the run. */
  value: string;
}
export interface QueryForm {
  module: string;
  fields: readonly string[];
  match: "all" | "any";
  conditions: readonly FormCondition[];
  sort: { field: string; order: "asc" | "desc" } | null;
  limit: string;
}

const TESTS: Record<FormKind, readonly FormTest[]> = {
  text: ["=", "!=", "contains", "starts", "ends", "is null", "is not null"],
  number: ["=", "!=", "<", "<=", ">", ">=", "is null", "is not null"],
  date: ["=", "!=", "<", "<=", ">", ">=", "is null", "is not null"],
  boolean: ["="],
  other: ["=", "!=", "is null", "is not null"],
};
export const testsOf = (kind: FormKind): readonly FormTest[] => TESTS[kind];

const ASKED = /^\{\{\s*[A-Za-z][A-Za-z0-9_]{0,49}\s*\}\}$/;

const literal = (value: string, kind: FormKind) =>
  ASKED.test(value) ||
  (kind === "number" && /^-?\d+(\.\d+)?$/.test(value)) ||
  (kind === "boolean" && /^(true|false)$/.test(value))
    ? value
    : quoted(value);

function conditionText({ field, test, value }: FormCondition, kind: FormKind): string {
  if (test === "is null" || test === "is not null") return `${field} ${test}`;
  if (test === "contains") return `${field} like ${quoted(`%${value}%`)}`;
  if (test === "starts") return `${field} like ${quoted(`${value}%`)}`;
  if (test === "ends") return `${field} like ${quoted(`%${value}`)}`;
  return `${field} ${test} ${literal(value, kind)}`;
}

/** The text the form stands for. */
export function formText(form: QueryForm, kinds: ReadonlyMap<string, FormKind>): string {
  const lines = [`select ${form.fields.join(", ") || "id"}`, `from ${form.module}`];
  if (form.conditions.length)
    lines.push(
      `where ${form.conditions
        .map((item) => conditionText(item, kinds.get(item.field) ?? "text"))
        .join(form.match === "all" ? "\n  and " : "\n  or ")}`,
    );
  if (form.sort) lines.push(`order by ${form.sort.field} ${form.sort.order}`);
  if (form.limit.trim()) lines.push(`limit ${form.limit.trim()}`);
  return lines.join("\n");
}

const typed = (value: Value): string =>
  typeof value === "object" ? `{{${value.param}}}` : String(value);

/** The form of a text, or null for a text that says more than the form can show. */
export function formOf(text: string): QueryForm | null {
  let query: Query;
  try {
    query = parseQuery(text);
  } catch {
    return null;
  }
  const { columns, where, orderBy, groupBy, limit, offset, module } = query;
  const plain = [...columns, ...orderBy].every(
    ({ path, aggregate, alias }) => path.length === 1 && !aggregate && !alias,
  );
  if (!plain || groupBy.length || orderBy.length > 1 || offset !== undefined) return null;
  const match = where && "any" in where ? "any" : "all";
  const list = !where ? [] : "all" in where ? where.all : "any" in where ? where.any : [where];
  const conditions: FormCondition[] = [];
  for (const item of list) {
    if (!("op" in item) || item.path.length !== 1) return null;
    const field = item.path[0] as string;
    if (item.op === "is null" || item.op === "is not null")
      conditions.push({ field, test: item.op, value: "" });
    else if (item.op === "like" && (item.start || item.end))
      conditions.push({
        field,
        test: item.start && item.end ? "contains" : item.end ? "starts" : "ends",
        value: typed(item.value),
      });
    else if (["=", "!=", "<", "<=", ">", ">="].includes(item.op) && "value" in item)
      conditions.push({ field, test: item.op as Compare, value: typed(item.value) });
    else return null;
  }
  const [sort] = orderBy;
  return {
    module,
    fields: columns.map(({ path }) => path[0] as string),
    match,
    conditions,
    sort: sort ? { field: sort.path[0] as string, order: sort.order } : null,
    limit: limit === undefined ? "" : typed(limit),
  };
}
