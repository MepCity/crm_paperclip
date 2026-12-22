import type { RecordActionKind } from "@crm/core/records";
import type { FilterItem } from "@/components/records/list/filter-panel";
import { english } from "@/i18n/catalogs";

type SystemProps = Pick<FilterItem, "systemEditor" | "systemOptions">;

const editorByLabel = {
  Locked: "locked",
  "Record Action": "record_action",
  "Related Records Action": "related_records_action",
  "Touched Records": "touched",
  "Untouched Records": "untouched",
} as const;

const activityParents = ["Leads", "Contacts", "Accounts", "Deals"];
const attachmentParents = [...activityParents, "Campaigns", "Tasks", "Events"];

/** Related lists the module registers, as offered by Related Records Action. */
function relatedModules(module: string) {
  return [
    { id: "Notes", label: english.metadata.relatedLists.notes },
    ...(attachmentParents.includes(module)
      ? [{ id: "Attachments", label: english.metadata.relatedLists.attachments }]
      : []),
    ...(activityParents.includes(module)
      ? [
          { id: "Tasks", label: english.metadata.modules.Tasks.plural },
          { id: "Events", label: english.metadata.modules.Events.plural },
          { id: "Calls", label: english.metadata.modules.Calls.plural },
        ]
      : []),
  ];
}

/** Editor props for one of the five generic system filter rows, undefined for any other row. */
export function systemFilterProps(label: string, module: string): SystemProps | undefined {
  const systemEditor = editorByLabel[label as keyof typeof editorByLabel];
  if (!systemEditor) return undefined;
  const recordActions: readonly RecordActionKind[] =
    module === "Leads" ? ["created", "updated", "converted"] : ["created", "updated"];
  return {
    systemEditor,
    systemOptions: { relatedModules: relatedModules(module), recordActions },
  };
}
