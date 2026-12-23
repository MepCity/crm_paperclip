"use client";

import type { FieldDefinition, KanbanView, KanbanViewInput } from "@crm/core/records";
import { useMemo } from "react";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModule, useSaveKanbanView } from "@/lib/api/client/hooks";
import { KanbanSettingsDialog } from "./kanban-settings-dialog";

const NUMERIC_TYPES = new Set(["currency", "integer", "double", "bigint"]);
const HIDDEN_CARD_TYPES = new Set([
  "textarea",
  "multiselectpicklist",
  "multiselectlookup",
  "subform",
  "imageupload",
  "fileupload",
  "profileimage",
]);

/** Fields a board can be categorized by: dropping a card writes the field, so it must be writable. */
export const kanbanGroupFields = (fields: readonly FieldDefinition[]) =>
  fields.filter((field) => field.dataType === "picklist" && field.views.view && !field.readOnly);

/** Creates or changes one saved Kanban view of a module. */
export function KanbanViewDialog({
  module,
  linkField,
  view,
  onSaved,
  onCancel,
}: {
  module: string;
  /** The field that names a record; it is always on the card. */
  linkField: string;
  /** Omitted: a new view. */
  view?: KanbanView;
  onSaved: (view: KanbanView) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const metadata = useModule(module);
  const save = useSaveKanbanView(module);
  const options = useMemo(() => {
    const fields = (metadata.data?.fields ?? []).map((field) => adapter.adaptField(module, field));
    const toOption = (field: FieldDefinition) => ({ value: field.apiName, label: field.label });
    return {
      categorize: kanbanGroupFields(fields).map(toOption),
      aggregate: fields.filter((field) => NUMERIC_TYPES.has(field.dataType)).map(toOption),
      cardFields: fields
        .filter((field) => !HIDDEN_CARD_TYPES.has(field.dataType))
        .map((field) => ({
          apiName: field.apiName,
          label: field.label,
          custom: field.custom,
          ...(field.apiName === linkField ? { required: true } : {}),
        })),
    };
  }, [adapter, metadata.data, module, linkField]);
  if (!metadata.data) return null;
  const initial: KanbanViewInput = view
    ? { ...view, fields: [...view.fields] }
    : {
        name: "",
        categorizeBy: "",
        aggregateBy: null,
        headerStyle: "mono_color",
        fields: [linkField],
        sharedTo: "only_me",
      };
  return (
    <KanbanSettingsDialog
      open
      mode={view ? "edit" : "create"}
      initial={initial}
      categorizeOptions={options.categorize}
      aggregateOptions={options.aggregate}
      headerStyleOptions={[{ value: "mono_color", label: t("records.kanban.singleColor") }]}
      fieldOptions={options.cardFields}
      onSave={async (input) => {
        const saved = await save.mutateAsync(
          view
            ? { id: view.id, input: input as KanbanViewInput }
            : { input: input as KanbanViewInput },
        );
        toast({ variant: "success", title: t("records.kanban.saved") });
        onSaved(saved);
      }}
      onCancel={onCancel}
    />
  );
}
