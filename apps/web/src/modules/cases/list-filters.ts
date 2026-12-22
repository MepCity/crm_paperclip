import type { FieldDefinition } from "@crm/core/records";
import type { FilterEditorDefinition } from "@/components/records/list/filter-editor";
import type { FilterGroup } from "@/components/records/list/filter-panel";
import type { ModuleKey } from "@/components/ui/later-module";
import { english } from "@/i18n/catalogs";
import { type FilterFieldType, filterOperators } from "@/lib/records/filter-operators";
import { relatedModuleGroup } from "../related-module-group";
import type { ModuleScreenDefinition } from "../types";

type Input = Parameters<ModuleScreenDefinition["buildFilterGroups"]>[0];

/** System Defined Filters rows KL-17 - KL-22 in reference CRM order. */
const systemRows: readonly [string, ModuleKey?][] = [
  ["Latest Email Status", "M10"],
  ["Locked"],
  ["Record Action"],
  ["Related Records Action"],
  ["Touched Records"],
  ["Untouched Records"],
];

/** Visible field filter rows KL-24 - KL-31 followed by DOM-only catalog order. */
const initialFieldLabels = [
  "Account Name",
  "Case Number",
  "Case Origin",
  "Case Owner",
  "Case Reason",
  "Connected To",
  "Created By",
  "Created Time",
  "Deal Name",
  "Email",
  "Last Activity Time",
  "Modified By",
  "Modified Time",
  "No. of comments",
  "Phone",
  "Priority",
  "Product Name",
  "Related To",
  "Reported By",
  "Status",
  "Subject",
  "Tag",
  "Type",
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

export function buildCasesFilterGroups(input: Input): readonly FilterGroup[] {
  const labels = new Map(
    input.fields.map((field) => [
      field.apiName === input.linkField ? "Subject" : field.label,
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
                  { id: "Tasks", label: english.metadata.modules.Tasks.plural },
                  { id: "Events", label: english.metadata.modules.Events.plural },
                  { id: "Calls", label: english.metadata.modules.Calls.plural },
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
    relatedModuleGroup("Cases"),
  ];
}

export const casesFilterGroups = buildCasesFilterGroups({
  fields: [],
  users: [],
  linkField: "Subject",
  currencyCode: "TRY",
});
