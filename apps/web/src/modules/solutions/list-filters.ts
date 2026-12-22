import type { FieldDefinition } from "@crm/core/records";
import type { FilterEditorDefinition } from "@/components/records/list/filter-editor";
import type { FilterGroup } from "@/components/records/list/filter-panel";
import type { ModuleKey } from "@/components/ui/later-module";
import { english } from "@/i18n/catalogs";
import { type FilterFieldType, filterOperators } from "@/lib/records/filter-operators";
import { relatedModuleGroup } from "../related-module-group";
import type { ModuleScreenDefinition } from "../types";

type Input = Parameters<ModuleScreenDefinition["buildFilterGroups"]>[0];

/** System Defined Filters rows SL-17 - SL-21 in reference CRM order (no Latest Email Status). */
const systemRows: readonly [string, ModuleKey?][] = [
  ["Locked"],
  ["Record Action"],
  ["Related Records Action"],
  ["Touched Records"],
  ["Untouched Records"],
];

/** Visible field filter rows in reference CRM capture (SL-23 - SL-31). */
const initialFieldLabels = [
  "Connected To",
  "Created By",
  "Created Time",
  "Last Activity Time",
  "Modified By",
  "Modified Time",
  "No. of comments",
  "Product Name",
  "Solution Number",
];

const fieldModuleKeys: Readonly<Record<string, ModuleKey>> = {
  "Product Name": "P2",
};

function editor(field: FieldDefinition, input: Input): FilterEditorDefinition | undefined {
  if (field.apiName === "Product_Name") {
    // Unregistered target Products (P2): no text-match editor, drawn with laterModule="P2"
    return undefined;
  }
  const special =
    field.apiName === "Connected_To__s" ? "multilookup" : field.apiName === "Tag" ? "tag" : null;
  if (!special && field.dataType !== "autonumber" && !(field.dataType in filterOperators))
    return undefined;
  // Autonumbers (Solution/Case Number) match as text.
  const fieldType =
    special ?? (field.dataType === "autonumber" ? "text" : (field.dataType as FilterFieldType));
  return {
    fieldType,
    ...(fieldType === "picklist"
      ? {
          options: field.picklist?.map((option) => ({
            id: option.storedValue,
            label: option.displayValue,
          })),
        }
      : {}),
    ...(fieldType === "ownerlookup"
      ? {
          options: input.users.map((user) => ({
            id: user.userId,
            label: user.name,
            ...(user.email ? { detail: user.email } : {}),
          })),
        }
      : {}),
    ...(fieldType === "currency" ? { currencyCode: input.currencyCode } : {}),
  };
}

export function buildSolutionsFilterGroups(input: Input): readonly FilterGroup[] {
  const labels = new Map(
    input.fields.map((field) => [
      field.apiName === input.linkField ? "Solution Title" : field.label,
      field,
    ]),
  );
  const remaining = [...labels.keys()]
    .filter((label) => !initialFieldLabels.includes(label))
    .sort();

  return [
    {
      id: "system",
      label: english.records.filter.systemDefined,
      items: systemRows.map(([label, moduleKey], index) => ({
        id: `system-${index}`,
        label,
        ...(moduleKey
          ? { laterModule: moduleKey }
          : {
              systemEditor: (
                {
                  Locked: "locked",
                  "Record Action": "record_action",
                  "Related Records Action": "related_records_action",
                  "Touched Records": "touched",
                  "Untouched Records": "untouched",
                } as const
              )[
                label as
                  | "Locked"
                  | "Record Action"
                  | "Related Records Action"
                  | "Touched Records"
                  | "Untouched Records"
              ],
              systemOptions: {
                relatedModules: [
                  { id: "Notes", label: english.metadata.relatedLists.notes },
                  { id: "Attachments", label: english.metadata.relatedLists.attachments },
                ],
              },
            }),
      })),
    },
    {
      id: "fields",
      label: english.records.filter.byFields,
      items: [...initialFieldLabels, ...remaining].map((label, index) => {
        const field = labels.get(label);
        const definition = field ? editor(field, input) : undefined;
        const laterModule = fieldModuleKeys[label];
        return {
          id: field?.apiName ?? `field-${index}`,
          label,
          ...(definition ? { editor: definition } : { disabled: true }),
          ...(laterModule ? { laterModule } : {}),
        };
      }),
    },
    relatedModuleGroup("Solutions"),
  ];
}

export const solutionsFilterGroups = buildSolutionsFilterGroups({
  fields: [],
  users: [],
  linkField: "Solution_Title",
  currencyCode: "TRY",
});
