import { addressPartNames, isAddress } from "./address-fields";
import { hiddenWithFormulas } from "./calculated";
import type { FieldDefinition } from "./contract";
import { DEAL_TEAM_FIELD, DEAL_TEAM_MODULE } from "./deal-team";
import { rollupFields } from "./rollup";

type FieldsOf = (module: string) => readonly FieldDefinition[] | undefined;

/** Includes calculated fields that would expose a hidden value. */
export function concealedFields(fieldsOf: FieldsOf) {
  const concealed = (
    module: string,
    hiddenOf: (module: string) => ReadonlySet<string>,
    canView: (module: string) => boolean,
    /** The modules that asked, so that a circle of rollups ends. */
    asking: readonly string[] = [],
  ): ReadonlySet<string> => {
    const hidden = hiddenOf(module);
    const fields = fieldsOf(module);
    if (!fields) return hidden;
    const rollups = fields.filter(({ rollup }) => {
      if (!rollup) return false;
      if (rollup.subform) return hidden.has(rollup.field);
      if (!canView(rollup.module)) return true;
      const children = fieldsOf(rollup.module);
      if (!children) return true;
      const unseen = asking.includes(rollup.module)
        ? hiddenWithFormulas(hiddenOf(rollup.module), children, rollup.module)
        : concealed(rollup.module, hiddenOf, canView, [...asking, module]);
      return rollupFields(rollup).some((name) => unseen.has(name));
    });
    // The rows of the team tell the owner and, with a percentage and its amount, the deal amount.
    const team =
      module === DEAL_TEAM_MODULE && (hidden.has("Amount") || hidden.has("Owner"))
        ? fields.filter(({ apiName }) => apiName === DEAL_TEAM_FIELD)
        : [];
    const telling = [...rollups, ...team];
    return hiddenWithFormulas(
      telling.length ? new Set([...hidden, ...telling.map((field) => field.apiName)]) : hidden,
      fields,
      module,
    );
  };
  return (
    module: string,
    hiddenOf: (module: string) => ReadonlySet<string>,
    canView: (module: string) => boolean,
  ) => concealed(module, hiddenOf, canView);
}

export const addressFieldsOf = (fieldsOf: FieldsOf) => (module: string, parent: string) =>
  fieldsOf(module)?.some((field) => field.apiName === parent && isAddress(field))
    ? addressPartNames(parent)
    : [];
