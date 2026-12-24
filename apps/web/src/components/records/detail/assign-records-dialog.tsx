"use client";

import type { ModuleApiName, ModuleRecordReference } from "@crm/core/records";
import { useState } from "react";
import { FormErrorBanner } from "@/components/records/form/form-error-banner";
import { SelectRecordDialog } from "@/components/records/form/select-record-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUpdateRecord, useUserNames } from "@/lib/api/client/hooks";
import { resolveModuleScreenByApiName } from "@/modules/registry";

/** Gives existing records of a related list to the open record, through their lookup field. */
export function AssignRecordsDialog({
  module,
  field,
  parent,
  onClose,
}: {
  module: ModuleApiName;
  field: string;
  parent: ModuleRecordReference;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const ownerNames = useUserNames();
  const update = useUpdateRecord(module);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function assign(references: readonly ModuleRecordReference[]) {
    setSaving(true);
    setError(null);
    try {
      for (const { id } of references)
        await update.mutateAsync({ id, input: { [field]: { ...parent } } });
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("records.links.failed"));
      setSaving(false);
    }
  }

  return (
    <SelectRecordDialog
      module={module}
      nameField={resolveModuleScreenByApiName(module)?.list.linkField ?? "id"}
      selection="multiple"
      title={t("records.links.assign", { title: adapter.getModulePlural(module) })}
      doneLabel={t("records.chrome.assign")}
      ownerNames={ownerNames}
      baseFilters={{ field, comparator: "not_equal", value: parent.id }}
      isSubmitting={saving}
      onDone={(references) => void assign(references)}
      onCancel={() => {
        if (!saving) onClose();
      }}
      beforeSearch={error ? <FormErrorBanner>{error}</FormErrorBanner> : undefined}
    />
  );
}
