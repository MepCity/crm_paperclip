import type { RecordActionKind } from "@crm/core/records";
import { CADENCE_FILTER_MODULES, EMAIL_FILTER_MODULES } from "@crm/core/records/outside-filters";
import type { FilterItem } from "@/components/records/list/filter-panel";
import { english } from "@/i18n/catalogs";

type SystemProps = Pick<FilterItem, "systemEditor" | "systemOptions">;

const editorByLabel = {
  Locked: "locked",
  "Record Action": "record_action",
  "Related Records Action": "related_records_action",
  "Touched Records": "touched",
  "Untouched Records": "untouched",
  "Latest Email Status": "latest_email",
  Cadences: "cadences",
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

/** Editor props for one of the generic system filter rows, undefined where it has no meaning. */
export function systemFilterProps(label: string, module: string): SystemProps | undefined {
  const systemEditor = editorByLabel[label as keyof typeof editorByLabel];
  if (
    !systemEditor ||
    (systemEditor === "latest_email" && !EMAIL_FILTER_MODULES.includes(module)) ||
    (systemEditor === "cadences" && !CADENCE_FILTER_MODULES.includes(module))
  )
    return undefined;
  const recordActions: readonly RecordActionKind[] =
    module === "Leads" ? ["created", "updated", "converted"] : ["created", "updated"];
  return {
    systemEditor,
    systemOptions: { module, relatedModules: relatedModules(module), recordActions },
  };
}
