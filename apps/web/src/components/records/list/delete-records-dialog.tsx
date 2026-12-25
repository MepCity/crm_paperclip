"use client";

import { formatNumber } from "@crm/core/format";
import type { ModuleApiName, RecordData } from "@crm/core/records";
import { useState } from "react";
import { DeleteNote } from "@/components/records/delete-note";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { useDeleteRecords } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";

/** Asks before the chosen records of a list go to the recycle bin, and says what goes along. */
export function DeleteRecordsDialog({
  module,
  ids,
  records,
  linkField,
  singular,
  plural,
  onClose,
  onDone,
}: {
  module: ModuleApiName;
  ids: readonly string[];
  /** The records on screen; a single one is named. */
  records: readonly Pick<RecordData, "id" | "fields">[];
  linkField: string;
  singular: string;
  plural: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const deleteRecords = useDeleteRecords(module);
  const [error, setError] = useState<string | null>(null);
  const [first] = ids;
  const one = ids.length === 1;
  const name = String(records.find(({ id }) => id === first)?.fields[linkField] || first);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => {
        if (!open && !deleteRecords.isPending) onClose();
      }}
      title={t("records.list.deleteSelected")}
      // Says which records go, so a wrong tick is seen in time.
      message={`${one ? singular : plural}: ${one ? name : formatNumber(ids.length, format)}`}
      details={<DeleteNote module={module} ids={ids} />}
      confirmLabel={t("common.actions.delete")}
      cancelLabel={t("common.actions.cancel")}
      tone="danger"
      busy={deleteRecords.isPending}
      errorMessage={error}
      onConfirm={async () => {
        setError(null);
        try {
          await deleteRecords.mutateAsync([...ids]);
          onDone();
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : t("records.detail.deleteFailed"));
          // Keeps the question open.
          throw failure;
        }
      }}
    />
  );
}
