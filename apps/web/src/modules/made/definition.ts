import { MADE_NAME_FIELD, type MadeModuleName } from "@crm/core/records/made-modules";
import { webformUsageList } from "@/components/records/webforms/webform-usage-list";
import { Icons } from "@/components/ui/icon";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import { activityLists, attachmentsList, notesList } from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";
import { madeListConfig } from "./list-config";

const definitions = new Map<string, ModuleScreenDefinition>();

/**
 * The screens of a module an administrator made (ADR 0025). Its names here are placeholders:
 * people see the ones of their organization, which every label looks up.
 */
export function madeScreenDefinition(module: MadeModuleName): ModuleScreenDefinition {
  const known = definitions.get(module);
  if (known) return known;
  const definition = inventoryScreenDefinition({
    list: madeListConfig(module),
    navigation: { id: module, icon: Icons.grid },
    searchColumns: [MADE_NAME_FIELD, "Email", "Owner"],
    merge: {
      criterionFields: [MADE_NAME_FIELD, "Email"],
      matchingColumns: [MADE_NAME_FIELD, "Email", "Owner", "Created_Time"],
    },
    form: { omitted: [...INVENTORY_OMITTED_FIELDS, "Record_Image"] },
    businessCard: ["Owner", "Email", "Modified_Time"],
    relatedLists: [
      notesList(module),
      attachmentsList(module, 2),
      ...activityLists(module, 3),
      webformUsageList(module, 6),
    ],
  });
  definitions.set(module, definition);
  return definition;
}
