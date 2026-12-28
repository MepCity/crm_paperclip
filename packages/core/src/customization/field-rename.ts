import { type FieldDefinition, lookupTargetModules } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { renameFormulaFields } from "../records/formula/parse";
import {
  linkedRelatedColumnKey,
  linkedRelatedColumnKeys,
  lookupRelatedListId,
} from "../records/related-list-ids";
import { renameCriteria } from "../records/validation-rules";
import type { CustomizationSnapshot, FieldProperties } from "./types";

export interface FieldRename {
  module: string;
  /** The parent and any derived fields, by their stable identities. */
  fieldIds: ReadonlySet<string>;
  /** New API name by old API name. */
  names: ReadonlyMap<string, string>;
  hiddenModules?: readonly string[];
}

export const nameAfter =
  ({ names }: FieldRename) =>
  (name: string) =>
    names.get(name) ?? name;

export function renamedRelatedListKeys(
  parent: string,
  module: string,
  field: FieldDefinition,
  apiName: string,
  fields: readonly FieldDefinition[],
) {
  if (field.dataType === "lookup" && lookupTargetModules(field).includes(parent))
    return {
      before: [lookupRelatedListId(module, field.apiName)],
      after: lookupRelatedListId(module, apiName),
    };
  if (field.dataType === "multiselectlookup") {
    const link = linkedRelatedColumnKeys(parent, module, fields).find(
      (one) => one.field === field.apiName,
    );
    if (link)
      return {
        before: link.legacy ? [link.key, link.legacy] : [link.key],
        after: linkedRelatedColumnKey(module, apiName),
      };
  }
}

/** Layouts, business cards, validation/layout rules and dependencies already use stable IDs. */
export function renamedDefinition(
  snapshot: CustomizationSnapshot,
  owner: string,
  rename: FieldRename,
  listKeys?: ReturnType<typeof renamedRelatedListKeys>,
): CustomizationSnapshot {
  const { module, names, fieldIds } = rename;
  const prefix = `${module}.`;
  const name = nameAfter(rename);
  const rewrite = <T extends Partial<FieldProperties>>(properties: T): T => {
    let next = properties;
    const { formula, rollup } = properties;
    if (owner === module && formula) {
      const expression = renameFormulaFields(formula.expression, (ref) =>
        ref.startsWith(prefix) ? prefix + name(ref.slice(prefix.length)) : name(ref),
      );
      if (expression !== formula.expression)
        next = { ...next, formula: { ...formula, expression } };
    }
    if (rollup?.module === module) {
      const { field, aggregate, criteria, subform } = rollup;
      if (
        names.has(field) ||
        (!subform &&
          ((aggregate !== undefined && names.has(aggregate)) ||
            criteriaRows(criteria ?? null).some((row) => names.has(row.field))))
      )
        next = {
          ...next,
          rollup: {
            ...rollup,
            field: name(field),
            ...(!subform && aggregate !== undefined ? { aggregate: name(aggregate) } : {}),
            ...(!subform && criteria ? { criteria: renameCriteria(criteria, name) } : {}),
          },
        };
    }
    return next;
  };
  const fields = snapshot.fields.map((field) => {
    const next = rewrite(field);
    const apiName =
      owner === module && fieldIds.has(field.id) ? name(field.apiName) : field.apiName;
    return apiName === field.apiName ? next : { ...next, apiName };
  });
  const patches = Object.entries(snapshot.fieldPatches).map(
    ([id, properties]) => [id, rewrite(properties)] as const,
  );
  let mapping = snapshot.conversionMapping;
  if (owner === "Leads" && mapping) {
    const next = { ...mapping };
    for (const [target, pairs] of Object.entries(mapping)) {
      if (
        !Object.entries(pairs).some(
          ([key, value]) =>
            (target === module && names.has(key)) ||
            (module === "Leads" && value !== null && names.has(value)),
        )
      )
        continue;
      next[target as keyof typeof next] = Object.fromEntries(
        Object.entries(pairs).map(([key, value]) => [
          target === module ? name(key) : key,
          module === "Leads" && value !== null ? name(value) : value,
        ]),
      );
      mapping = next;
    }
  }
  let columns = snapshot.relatedListColumns;
  if (columns) {
    const next = { ...columns };
    for (const [id, selection] of Object.entries(columns))
      if (selection.module === module && selection.fields.some((field) => names.has(field)))
        next[id] = { ...selection, fields: selection.fields.map(name) };
    if (listKeys) {
      const prior = listKeys.before.find((id) => next[id]?.module === module);
      const selection = prior ? next[prior] : undefined;
      if (selection) {
        for (const id of listKeys.before) if (next[id]?.module === module) delete next[id];
        next[listKeys.after] = selection;
      }
    }
    if (Object.entries(next).some(([id, selection]) => columns?.[id] !== selection)) columns = next;
  }
  if (
    fields.every((field, i) => field === snapshot.fields[i]) &&
    patches.every(([id, properties]) => properties === snapshot.fieldPatches[id]) &&
    mapping === snapshot.conversionMapping &&
    columns === snapshot.relatedListColumns
  )
    return snapshot;
  return {
    ...snapshot,
    fields,
    fieldPatches: Object.fromEntries(patches),
    ...(mapping ? { conversionMapping: mapping } : {}),
    ...(columns ? { relatedListColumns: columns } : {}),
    revision: snapshot.revision + 1,
  };
}
