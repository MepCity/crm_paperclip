import type { FieldDefinition } from "@crm/core/records";
import type { FilterEditorDefinition } from "@/components/records/list/filter-editor";
import type { FilterGroup } from "@/components/records/list/filter-panel";
import type { ModuleKey } from "@/components/ui/later-module";
import { type FilterFieldType, filterOperators } from "@/lib/records/filter-operators";
import { relatedModuleGroup } from "../related-module-group";
import { systemFilterProps } from "../system-filter-props";
import type { ModuleScreenDefinition } from "../types";

type Input = Parameters<ModuleScreenDefinition["buildFilterGroups"]>[0];
const systemRows: readonly [string, ModuleKey?][] = [
  ["Activities"],
  ["Campaigns"],
  ["Latest Email Status", "M10"],
  ["Locked"],
  ["Record Action"],
  ["Related Records Action"],
  ["Touched Records"],
  ["Untouched Records"],
  ["Cadences", "P3"],
];
const initialFieldLabels = [
  "Account Name",
  "Assistant",
  "Asst Phone",
  "Connected To",
  "Contact Name",
  "Contact Owner",
];
function editor(field: FieldDefinition, input: Input): FilterEditorDefinition | undefined {
  const special =
    field.apiName === "Connected_To__s"
      ? "multilookup"
      : field.apiName === "Tag"
        ? "tag"
        : ["Mailing_Address", "Other_Address"].includes(field.apiName)
          ? "compound_address"
          : null;
  if (!special && !(field.dataType in filterOperators)) return undefined;
  const fieldType = special ?? (field.dataType as FilterFieldType);
  return {
    fieldType,
    ...(fieldType === "tag" ? { tagModule: "Contacts" as const } : {}),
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
export function buildContactsFilterGroups(input: Input): readonly FilterGroup[] {
  const labels = new Map(
    input.fields.map((field) => [
      field.apiName === input.linkField ? "Contact Name" : field.label,
      field,
    ]),
  );
  const remaining = [...labels.keys()]
    .filter((label) => !initialFieldLabels.includes(label))
    .sort();
  return [
    {
      id: "system",
      label: "System Defined Filters",
      items: systemRows.map(([label, laterModule], index) => {
        if (label === "Activities") {
          return {
            id: "Activities",
            label,
            systemEditor: "activities" as const,
          };
        }
        if (label === "Campaigns") {
          return {
            id: "Campaigns",
            label,
            systemEditor: "campaigns" as const,
          };
        }
        return {
          id: `system-${index}`,
          label,
          ...(laterModule
            ? { laterModule }
            : (systemFilterProps(label, "Contacts") ?? { disabled: true })),
        };
      }),
    },
    {
      id: "fields",
      label: "Filter By Fields",
      items: [...initialFieldLabels, ...remaining].map((label, index) => {
        const field = labels.get(label);
        const definition = field ? editor(field, input) : undefined;
        return {
          id: field?.apiName ?? `field-${index}`,
          label,
          ...(definition ? { editor: definition } : { disabled: true }),
        };
      }),
    },
    relatedModuleGroup("Contacts", [
      "Calls",
      "Cases",
      "Contact Product Relation (Products)",
      "Contacts (Reporting Contacts)",
      "Deal Contact Role (Contact Roles)",
      "Deals",
      "Emails",
      "Invitees (Invited Meetings)",
      "Invoices",
      "Leads (Connected Records)",
      "Leads (Converted Leads)",
      "Meetings",
      "Notes",
      "Purchase Orders",
      "Quotes",
      "Sales Orders",
      "Tasks",
    ]),
  ];
}
export const contactsFilterGroups = buildContactsFilterGroups({
  fields: [],
  users: [],
  linkField: "Full_Name",
  currencyCode: "TRY",
});
