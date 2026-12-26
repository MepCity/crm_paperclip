import type { RecordData } from "../contract";
import { type CascadeRelation, cascadeRelations } from "../delete-cascade";
import { attachmentParent } from "./attachments/hooks";
import type { FixtureModuleStore } from "./hooks";
import { linkedTo } from "./list-query";
import { sortById } from "./query";
import { hasOpenRows } from "./versioned-map";

export interface CascadeRow {
  module: string;
  record: RecordData;
}

const parentKey = (module: string, id: string) => `${module}:${id}`;

/** By related module: its reference fields, each with the parents whose deletion it follows. */
type AddedRelations = (module: string) => readonly CascadeRelation[];
const none: AddedRelations = () => [];
const relations = (module: string, added: AddedRelations) => [
  ...cascadeRelations(module),
  ...added(module),
];

function parentsByField(modules: Iterable<string>, added: AddedRelations) {
  const result = new Map<string, Map<string, Set<string>>>();
  for (const parent of modules)
    for (const { module, fields } of relations(parent, added)) {
      const known = result.get(module) ?? new Map<string, Set<string>>();
      for (const field of fields)
        known.set(field, (known.get(field) ?? new Set<string>()).add(parent));
      result.set(module, known);
    }
  return result;
}

/** The records whose deletion takes this one along. */
export function cascadeParents(
  module: string,
  record: RecordData,
  modules: Iterable<string>,
  added = none,
) {
  return [...(parentsByField(modules, added).get(module) ?? [])].flatMap(([field, parents]) => {
    const ref = attachmentParent(record.fields[field]);
    return ref && parents.has(ref.module) ? [{ field, ...ref }] : [];
  });
}

/**
 * Each root with everything that is deleted with it: its related records, theirs, and so on. A
 * record two roots share goes with the first of them, and so does a root another root owns, which
 * then has no tree of its own. Related records are found by the index of their links, so that a
 * delete costs what it deletes and not what the organization holds; an undone import deletes
 * thousands of records one after the other.
 */
export function cascadeTrees(
  stores: ReadonlyMap<string, FixtureModuleStore>,
  module: string,
  roots: readonly RecordData[],
  added = none,
): CascadeRow[][] {
  const byField = parentsByField(stores.keys(), added);
  const indexes = new Map<string, Map<string, RecordData[]>>();
  const childrenOf = (child: string, { module: parent, record: { id } }: CascadeRow) => {
    const rows = stores.get(child)?.records;
    if (rows && !hasOpenRows(rows)) {
      const found = new Set<RecordData>();
      for (const [field, parents] of byField.get(child) ?? [])
        if (parents.has(parent))
          for (const row of linkedTo(rows, field, id))
            if (attachmentParent(row.fields[field])?.module === parent) found.add(row);
      return found.size > 1 ? sortById(found) : [...found];
    }
    let index = indexes.get(child);
    if (!index) {
      index = new Map();
      const fields = [...(byField.get(child) ?? [])];
      for (const record of stores.get(child)?.records.values() ?? [])
        for (const [field, parents] of fields) {
          const ref = attachmentParent(record.fields[field]);
          if (!ref || !parents.has(ref.module)) continue;
          const key = parentKey(ref.module, ref.id);
          const known = index.get(key);
          if (known) known.push(record);
          else index.set(key, [record]);
        }
      indexes.set(child, index);
    }
    return index.get(parentKey(parent, id)) ?? [];
  };
  const taken = new Set<string>();
  return roots.flatMap((root) => {
    if (taken.has(parentKey(module, root.id))) return [];
    taken.add(parentKey(module, root.id));
    const tree: CascadeRow[] = [{ module, record: root }];
    // The list grows while it is walked, so a loop of parents ends at the first repetition.
    for (const row of tree)
      for (const relation of relations(row.module, added)) {
        if (!stores.has(relation.module)) continue;
        for (const record of childrenOf(relation.module, row)) {
          const key = parentKey(relation.module, record.id);
          if (taken.has(key)) continue;
          taken.add(key);
          tree.push({ module: relation.module, record });
        }
      }
    return [tree];
  });
}

/** Rows of several trees by module, the module of the roots first. */
export function rowsByModule(trees: readonly (readonly CascadeRow[])[]): Map<string, RecordData[]> {
  const result = new Map<string, RecordData[]>();
  for (const tree of trees)
    for (const { module, record } of tree) {
      const known = result.get(module);
      if (known) known.push(record);
      else result.set(module, [record]);
    }
  return result;
}
