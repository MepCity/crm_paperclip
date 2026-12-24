import { isClosed } from "@crm/core/masking/model";
import type { FieldDefinition } from "@crm/core/records";
import type { MultiSelectOption } from "@/components/ui/multi-select";
import { type FilterFieldType, filterOperators } from "@/lib/records/filter-operators";
import type { FilterEditorDefinition } from "./filter-editor";
import type { FilterGroup, FilterItem } from "./filter-panel";

/** Keep module-specific editors, but resolve every field row against the active schema. */
export function effectiveFilterGroups(
  groups: readonly FilterGroup[],
  fields: readonly FieldDefinition[],
  linkField: string,
  linkLabel: string,
  /** Choices of user fields, and the sign of money fields, that no module lists by name. */
  choices: { users?: readonly MultiSelectOption[]; currencyCode?: string } = {},
): FilterGroup[] {
  const visible = fields.filter((field) => field.views.view && !isClosed(field));
  return groups.map((group) => {
    if (group.id !== "fields") return group;
    const used = new Set<string>();
    const items = group.items.flatMap((item): FilterItem[] => {
      const field = visible.find(
        (field) =>
          field.apiName === item.id ||
          field.label === item.label ||
          (item.label === linkLabel && field.apiName === linkField),
      );
      if (!field) return [];
      used.add(field.apiName);
      return [{ ...item, id: field.apiName, label: field.label, custom: field.custom }];
    });
    for (const field of visible) {
      // The rows of a subform are found through what adds them up.
      if (used.has(field.apiName) || field.subform) continue;
      let editor: FilterEditorDefinition | undefined;
      if (Object.hasOwn(filterOperators, field.dataType)) {
        editor = { fieldType: field.dataType as FilterFieldType };
        if (field.dataType === "ownerlookup") editor.options = choices.users ?? [];
        if (field.dataType === "currency") editor.currencyCode = choices.currencyCode;
        if (field.picklist)
          editor.options = field.picklist.map((option) => ({
            id: option.storedValue,
            label: option.displayValue,
          }));
      }
      items.push({
        id: field.apiName,
        label: field.label,
        custom: field.custom,
        ...(editor ? { editor } : { disabled: true }),
      });
    }
    return { ...group, items };
  });
}

/** Shown together as the full name, so they have no place of their own on a record page. */
const NAME_PARTS: ReadonlySet<string> = new Set(["First_Name", "Last_Name"]);

/** A view's own columns. "Open Leads" and "Junk Leads" list the two name parts separately. */
export function effectiveColumns(
  names: readonly string[],
  fields: readonly FieldDefinition[],
): FieldDefinition[] {
  const byName = new Map(
    fields
      .filter((field) => field.views.view || NAME_PARTS.has(field.apiName))
      .map((field) => [field.apiName, field]),
  );
  return names.flatMap((name) => {
    const field = byName.get(name);
    return field ? [field] : [];
  });
}
