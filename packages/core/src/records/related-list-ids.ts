import { type FieldDefinition, lookupTargetModules } from "./contract";
import { isMultiLookup } from "./multi-lookup";

export const RELATED_LIST_COLUMN_LIMIT = 50;

/** The IDs of the cards made by fields belong to the parent record page. */
export const lookupRelatedListId = (module: string, field: string): string =>
  `custom-${module}-${field}`;

export const linkedRelatedListId = (module: string, field: string): string =>
  `linked-${module}-${field}`.toLowerCase();

/** Keep the screen ID for saved layouts, but distinguish case in column settings. */
export const linkedRelatedColumnKey = (module: string, field: string): string =>
  `linked-field-${module}-${field}`;

export const isLookupRelatedListKey = (key: string): boolean =>
  key.startsWith("custom-") || key.startsWith("linked-");

/** A legacy key is usable only if it identifies one lookup on this parent, across all profiles. */
export function linkedRelatedColumnKeys(
  parent: string,
  module: string,
  fields: readonly FieldDefinition[],
) {
  const links = fields.filter(
    (field) => isMultiLookup(field) && lookupTargetModules(field).includes(parent),
  );
  return links.map(({ apiName: field }) => {
    const legacy = linkedRelatedListId(module, field);
    return {
      field,
      key: linkedRelatedColumnKey(module, field),
      legacy: links.some(
        (other) => other.apiName !== field && linkedRelatedListId(module, other.apiName) === legacy,
      )
        ? undefined
        : legacy,
    };
  });
}
