import type { FieldMask } from "../masking/model";
import type {
  Criteria,
  FieldDefinition,
  LayoutSection,
  ListView,
  ModuleMetadata,
} from "./contract";
import { criteriaFields, ruleFields } from "./validation-rules";

/** What the viewer may not see or change in a module (ADR 0017 §8, per-field bullet). */
export interface FieldRestrictions {
  hidden: ReadonlySet<string>;
  readOnly: ReadonlySet<string>;
  /** Fields that carry a mask instead of their value (ADR 0053). */
  masks?: ReadonlyMap<string, FieldMask>;
}

/**
 * A masked field as its viewer uses it. A mask is a text, whatever is behind it, so a field that
 * stays masked is one: nothing calculates with it, links it or offers to filter by its kind. Outside
 * the application a value of the field's own kind stands for it.
 */
function maskedField<T extends FieldDefinition>(field: T, mask: FieldMask): T {
  const { type, open, style, count } = mask;
  const masked = { type, open, style, count };
  if (mask.open) return { ...field, masked };
  // Such a default would be the value of every new record.
  const { defaultValue: _, ...rest } = field;
  return {
    ...(rest as T),
    ...(mask.outside ? {} : { dataType: "text" as const }),
    massUpdate: false,
    unique: false,
    masked,
  };
}

/** Drops criteria nodes on hidden fields; empty groups vanish, a lone child stays grouped. */
function pruneCriteria(node: Criteria | null, hidden: ReadonlySet<string>): Criteria | null {
  if (!node) return null;
  if (!("group" in node)) return hidden.has(node.field) ? null : node;
  const group = node.group.flatMap((child) => {
    const kept = pruneCriteria(child, hidden);
    return kept ? [kept] : [];
  });
  return group.length ? { ...node, group } : null;
}

/**
 * Saved views never reference a field the viewer cannot see (dropped, not refused). A column can
 * hold a mask, so columns only lose what is `absent`.
 */
export function projectViewForViewer<T extends ListView>(
  view: T,
  hidden: ReadonlySet<string>,
  absent = hidden,
): T {
  if (hidden.size === 0) return view;
  return {
    ...view,
    columns: view.columns.filter((name) => !absent.has(name)),
    criteria: pruneCriteria(view.criteria, hidden),
    sort: view.sort && hidden.has(view.sort.field) ? null : view.sort,
  };
}

/** Fields that link to several modules name only those the viewer knows. */
export function withKnownTargets(
  fields: readonly FieldDefinition[],
  knows: (module: string) => boolean,
): readonly FieldDefinition[] {
  if (fields.every(({ lookup }) => lookup?.modules?.every(knows) ?? true)) return fields;
  return fields.map((field) =>
    field.lookup?.modules
      ? { ...field, lookup: { ...field.lookup, modules: field.lookup.modules.filter(knows) } }
      : field,
  );
}

/** Viewer-aware metadata: hidden fields are omitted, read-only fields are marked `readOnly`. */
export function projectMetadataForViewer<
  T extends ModuleMetadata & { fields: readonly FieldDefinition[] },
>(metadata: T, { hidden, readOnly, masks }: FieldRestrictions): T {
  if (hidden.size === 0 && readOnly.size === 0 && !masks?.size) return metadata;
  const unreadable = (name: string) => hidden.has(name) || masks?.get(name)?.open === false;
  const hiddenIds = new Set(
    metadata.fields.flatMap((field) =>
      "id" in field && unreadable(field.apiName) ? [field.id] : [],
    ),
  );
  const layout: LayoutSection[] = metadata.layout.map((section) => ({
    ...section,
    columns: section.columns.map((column) => column.filter((name) => !hidden.has(name))),
    fields: section.fields.filter((name) => !hidden.has(name)),
  }));
  return {
    ...metadata,
    businessCardFields: metadata.businessCardFields.filter((name) => !hidden.has(name)),
    ...(metadata.picklistHistory
      ? {
          picklistHistory: {
            ...metadata.picklistHistory,
            columns: metadata.picklistHistory.columns.filter((name) => !hidden.has(name)),
          },
        }
      : {}),
    fields: metadata.fields
      .filter((field) => !hidden.has(field.apiName))
      .map((field) => (readOnly.has(field.apiName) ? { ...field, readOnly: true } : field))
      .map((field) => {
        const mask = masks?.get(field.apiName);
        const history = field.historyTracking;
        const shown =
          history && hiddenIds.size
            ? {
                ...field,
                historyTracking: {
                  ...history,
                  fields: history.fields.filter((id) => !hiddenIds.has(id)),
                },
              }
            : field;
        return mask ? maskedField(shown, mask) : shown;
      }),
    layout,
    // The server still holds a child to a parent that this viewer cannot see.
    ...(metadata.fieldDependencies
      ? {
          fieldDependencies: metadata.fieldDependencies.filter(
            ({ parent, child }) => !hidden.has(parent) && !hidden.has(child),
          ),
        }
      : {}),
    // The server still applies such a rule; its condition would tell about the hidden field.
    ...(metadata.validationRules
      ? {
          validationRules: metadata.validationRules.filter(
            (rule) => !ruleFields(rule).some(unreadable),
          ),
        }
      : {}),
    ...(metadata.layoutRules
      ? {
          layoutRules: metadata.layoutRules
            .filter(
              (rule) =>
                !rule.conditions.some(({ criteria }) => criteriaFields(criteria).some(unreadable)),
            )
            .map((rule) => ({
              ...rule,
              conditions: rule.conditions.map((condition) => ({
                ...condition,
                showFields: condition.showFields.filter((name) => !hidden.has(name)),
                showSections: condition.showSections.map((section) => ({
                  ...section,
                  fields: section.fields.filter((name) => !hidden.has(name)),
                })),
                // Nobody is asked for a value they cannot enter.
                requireFields: condition.requireFields.filter(
                  (name) => !hidden.has(name) && !readOnly.has(name),
                ),
              })),
            })),
        }
      : {}),
  };
}
