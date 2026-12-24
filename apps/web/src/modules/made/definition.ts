import { MADE_NAME_FIELD, type MadeModuleName } from "@crm/core/records/made-modules";
import { Icons } from "@/components/ui/icon";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import { activityLists, attachmentsList, notesList } from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";

const definitions = new Map<string, ModuleScreenDefinition>();

/**
 * The screens of a module an administrator made (ADR 0025). Its names here are placeholders:
 * people see the ones of their organization, which every label looks up.
 */
export function madeScreenDefinition(module: MadeModuleName): ModuleScreenDefinition {
  const known = definitions.get(module);
  if (known) return known;
  const definition = inventoryScreenDefinition({
    apiName: module,
    navigation: { id: module, icon: Icons.grid },
    title: { field: MADE_NAME_FIELD, label: MADE_NAME_FIELD },
    searchColumns: [MADE_NAME_FIELD, "Email", "Owner"],
    merge: {
      criterionFields: [MADE_NAME_FIELD, "Email"],
      matchingColumns: [MADE_NAME_FIELD, "Email", "Owner", "Created_Time"],
    },
    sortFieldLabels: [
      "Created Time",
      "Email",
      "Last Activity Time",
      "Modified Time",
      "Name",
      "Owner",
      "Secondary Email",
    ],
    massActions: true,
    form: { omitted: [...INVENTORY_OMITTED_FIELDS, "Record_Image"] },
    businessCard: ["Owner", "Email", "Modified_Time"],
    relatedLists: [notesList(module), attachmentsList(module, 2), ...activityLists(module, 3)],
  });
  definitions.set(module, definition);
  return definition;
}
