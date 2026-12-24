import { isClosed } from "@crm/core/masking/model";
import type { FieldDefinition } from "@crm/core/records";
import type { FilterEditorDefinition } from "@/components/records/list/filter-editor";
import type { FilterGroup } from "@/components/records/list/filter-panel";
import { english } from "@/i18n/catalogs";
import { type FilterFieldType, filterOperators } from "@/lib/records/filter-operators";
import { relatedModuleGroup } from "../related-module-group";
import type { ModuleScreenDefinition } from "../types";

type Input = Parameters<ModuleScreenDefinition["buildFilterGroups"]>[0];

const systemEditors = {
  Locked: "locked",
  "Record Action": "record_action",
  "Related Records Action": "related_records_action",
  "Touched Records": "touched",
  "Untouched Records": "untouched",
} as const;
const systemRows = Object.keys(systemEditors) as (keyof typeof systemEditors)[];

function editor(field: FieldDefinition, input: Input): FilterEditorDefinition | undefined {
  const special =
    field.apiName === "Connected_To__s" ? "multilookup" : field.apiName === "Tag" ? "tag" : null;
  if (!special && field.dataType !== "autonumber" && !(field.dataType in filterOperators))
    return undefined;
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

/** System rows, then every field of the module by name, then its related modules. */
export function buildInventoryFilterGroups(module: string, input: Input): readonly FilterGroup[] {
  return [
    {
      id: "system",
      label: english.records.filter.systemDefined,
      items: systemRows.map((label, index) => ({
        id: `system-${index}`,
        label,
        systemEditor: systemEditors[label],
        systemOptions: {
          relatedModules: [
            { id: "Notes", label: english.metadata.relatedLists.notes },
            { id: "Attachments", label: english.metadata.relatedLists.attachments },
          ],
        },
      })),
    },
    {
      id: "fields",
      label: english.records.filter.byFields,
      items: input.fields
        .filter((field) => field.dataType !== "subform" && field.views.view && !isClosed(field))
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((field) => {
          const definition = editor(field, input);
          return {
            id: field.apiName,
            label: field.label,
            ...(definition ? { editor: definition } : { disabled: true }),
          };
        }),
    },
    relatedModuleGroup(module),
  ];
}
