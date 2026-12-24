import { splitPath } from "../definitions/report-relations";

/** Keys under which every stored definition keeps the API name, or id, of a field. */
const FIELD_KEYS: ReadonlySet<string> = new Set([
  "field",
  "fields",
  "fieldApiName",
  "dateField",
  "columns",
  "aggregate",
  "primaryField",
  "parent",
  "child",
  "showFields",
  "requireFields",
  "lockFields",
  "reviewFields",
]);
/** Keys of references such as `current.Rating`; never a plain field name. */
const REFERENCE_KEYS: ReadonlySet<string> = new Set(["ref", "values"]);
/** What somebody typed or chose; it may only look like a field name. */
const DATA_KEYS: ReadonlySet<string> = new Set(["value", "to", "defaultValue"]);
const TOKEN = /\$\{([^{}]{1,200})\}/g;

export interface NamedFieldsOptions {
  /** Module behind the first part of a dotted name: `current`, `Account_Name>Accounts`. */
  sources?: ReadonlyMap<string, string>;
}

type Sources = NonNullable<NamedFieldsOptions["sources"]>;

function fullName(name: string, own: string | null, sources: Sources): string | undefined {
  const { relation, field } = splitPath(name);
  const dot = name.lastIndexOf(".");
  if (relation !== null) return `${sources.get(relation) ?? relation}.${field}`;
  if (dot > 0) {
    const source = name.slice(0, dot);
    return `${sources.get(source) ?? source}.${name.slice(dot + 1)}`;
  }
  return own ? `${own}.${name}` : undefined;
}

/** The module whose fields the names below this part of a definition are. */
function moduleInside(node: object, own: string | null, sources: Sources, data: boolean) {
  const { module: named, target, of } = node as Record<string, unknown>;
  const about = [target, of].find((ref) => typeof ref === "string" && sources.has(ref));
  if (typeof about === "string") return sources.get(about) as string;
  return typeof named === "string" && !data ? named : own;
}

/**
 * Every field a stored definition names, as `Module.Field`: a report, a rule, a process, a form or
 * a page design. New kinds of definitions are covered as long as they keep field names under the
 * keys above, or in texts as `${Field}` or `${Module.Field}`.
 */
export function namedFields(
  definition: unknown,
  module: string | null,
  { sources = new Map() }: NamedFieldsOptions = {},
): ReadonlySet<string> {
  const found = new Set<string>();
  const add = (name: string, own: string | null) => {
    const full = fullName(name, own, sources);
    if (full) found.add(full);
  };
  const walk = (node: unknown, key: string, parent: string, own: string | null, data: boolean) => {
    if (typeof node === "string") {
      for (const [, token] of node.matchAll(TOKEN)) add(token as string, own);
      if (REFERENCE_KEYS.has(key)) {
        if (sources.has(node.slice(0, Math.max(0, node.lastIndexOf("."))))) add(node, own);
      } else if (!data && FIELD_KEYS.has(key)) add(node, own);
      // The two dates of a duration, and the date a delayed action counts from.
      else if (parent === "elapsed" || (parent === "scheduled" && key === "from")) add(node, own);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, key, parent, own, data);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    const inside = moduleInside(node, own, sources, data);
    for (const [name, child] of Object.entries(node))
      walk(child, name, key, inside, data || DATA_KEYS.has(name));
  };
  walk(definition, "", "", module, false);
  return found;
}

/** Texts beside a value that only describe it. */
const WORDS: ReadonlySet<string> = new Set([
  ...["id", "name", "label", "title", "description", "message", "module", "kind", "type"],
  ...["comparator", "operator", "groupOperator"],
]);

/**
 * Whether a definition says one of the `values` of a field: compares it with one, sets it to one,
 * or, as a process does, has a state for one. A value belongs to the field that the nearest part
 * around it names; one of a formula stands in quotes.
 */
export function namesValue(
  definition: unknown,
  module: string | null,
  /** The field as `Module.Field`, by name and by id. */
  field: readonly string[],
  values: readonly string[],
  { sources = new Map() }: NamedFieldsOptions = {},
): boolean {
  const isField = (name: string, own: string | null) =>
    field.includes(fullName(name, own, sources) ?? "");
  const walk = (node: unknown, key: string, own: string | null, about: boolean): boolean => {
    if (typeof node === "string") {
      if (about && !WORDS.has(key) && !FIELD_KEYS.has(key) && values.includes(node)) return true;
      return (
        [...node.matchAll(TOKEN)].some(([, token]) => isField(token as string, own)) &&
        values.some((value) => node.includes(`'${value}'`) || node.includes(`"${value}"`))
      );
    }
    if (Array.isArray(node)) return node.some((item) => walk(item, key, own, about));
    if (typeof node !== "object" || node === null) return false;
    const inside = moduleInside(node, own, sources, false);
    const entries = Object.entries(node);
    const named = entries.flatMap(([name, value]) =>
      NAMING_KEYS.has(name) && typeof value === "string" ? [value] : [],
    );
    const here = named.length ? named.some((name) => isField(name, inside)) : about;
    // Values by field, such as `{ Rating: "Active" }`.
    return entries.some(([name, child]) =>
      walk(child, name, inside, here || isField(name, inside)),
    );
  };
  return walk(definition, "", module, false);
}
const NAMING_KEYS: ReadonlySet<string> = new Set([
  ...["field", "fieldApiName", "apiName", "primaryField", "ref"],
]);
