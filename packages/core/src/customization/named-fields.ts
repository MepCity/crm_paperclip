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
    const { relation, field } = splitPath(name);
    const dot = name.lastIndexOf(".");
    if (relation !== null) found.add(`${sources.get(relation) ?? relation}.${field}`);
    else if (dot > 0) {
      const source = name.slice(0, dot);
      found.add(`${sources.get(source) ?? source}.${name.slice(dot + 1)}`);
    } else if (own) found.add(`${own}.${name}`);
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
    const { module: named, target, of } = node as Record<string, unknown>;
    const about = [target, of].find((ref) => typeof ref === "string" && sources.has(ref));
    const inside =
      typeof about === "string"
        ? (sources.get(about) as string)
        : typeof named === "string" && !data
          ? named
          : own;
    for (const [name, child] of Object.entries(node))
      walk(child, name, key, inside, data || DATA_KEYS.has(name));
  };
  walk(definition, "", "", module, false);
  return found;
}
