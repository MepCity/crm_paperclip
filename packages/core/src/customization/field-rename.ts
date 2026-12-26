import { criteriaRows } from "../records/criteria-pattern";
import { renameFormulaFields } from "../records/formula/parse";
import { renameCriteria } from "../records/validation-rules";
import type { CustomizationSnapshot, FieldProperties } from "./types";

export interface FieldRename {
  module: string;
  fieldId: string;
  from: string;
  hiddenModules?: readonly string[];
  to: string;
}

export const nameAfter =
  ({ from, to }: FieldRename) =>
  (name: string) =>
    name === from ? to : name;

/** Layouts, business cards, validation/layout rules and dependencies already use stable IDs. */
export function renamedDefinition(
  snapshot: CustomizationSnapshot,
  owner: string,
  rename: FieldRename,
): CustomizationSnapshot {
  const { module, fieldId, from, to } = rename;
  const name = nameAfter(rename);
  const rewrite = <T extends Partial<FieldProperties>>(properties: T): T => {
    let next = properties;
    const { formula, rollup } = properties;
    if (owner === module && formula) {
      const expression = renameFormulaFields(formula.expression, (ref) =>
        ref === `${module}.${from}` ? `${module}.${to}` : name(ref),
      );
      if (expression !== formula.expression)
        next = { ...next, formula: { ...formula, expression } };
    }
    if (rollup?.module === module) {
      const { field, aggregate, criteria, subform } = rollup;
      if (
        field === from ||
        (!subform &&
          (aggregate === from || criteriaRows(criteria ?? null).some((row) => row.field === from)))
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
    return owner === module && field.id === fieldId ? { ...next, apiName: to } : next;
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
            (target === module && key === from) || (module === "Leads" && value === from),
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
  if (
    fields.every((field, i) => field === snapshot.fields[i]) &&
    patches.every(([id, properties]) => properties === snapshot.fieldPatches[id]) &&
    mapping === snapshot.conversionMapping
  )
    return snapshot;
  return {
    ...snapshot,
    fields,
    fieldPatches: Object.fromEntries(patches),
    ...(mapping ? { conversionMapping: mapping } : {}),
    revision: snapshot.revision + 1,
  };
}
