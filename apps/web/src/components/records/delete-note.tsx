"use client";

import type { RecordId } from "@crm/core/records";
import { deletedWith } from "@crm/core/records/delete-cascade";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useDeletePreview } from "@/lib/api/client/hooks";

/**
 * Under the question of a delete confirmation: which related records go with a record of this
 * module, how many of them these records have, and what would refuse the delete.
 */
export function DeleteNote({ module, ids }: { module: string; ids: readonly RecordId[] }) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const modules = deletedWith(module);
  const preview = useDeletePreview(module, modules.length ? ids : []).data;
  if (!modules.length) return null;
  // Notes and attachments are lists of a record rather than modules with a name of their own.
  const label = (name: string) =>
    name === "Notes" || name === "Attachments"
      ? adapter.getRelatedListTitle(name.toLowerCase(), name)
      : adapter.getModulePlural(name);
  const { related = [], refusal } = preview ?? {};
  return (
    <div className="mb-(--size-confirm-dialog-message-actions-gap) text-md font-normal text-confirm-dialog-body">
      <p>{t("records.detail.deleteNote", { modules: modules.map(label).join(", ") })}</p>
      {preview && !refusal ? (
        <p className="mt-2">
          {related.length
            ? t("records.detail.deleteCounts", {
                records: related.map((row) => `${label(row.module)} (${row.count})`).join(", "),
              })
            : t("records.detail.deleteCountsNone")}
        </p>
      ) : null}
      {refusal ? (
        <p role="status" className="mt-2 text-danger">
          {t(`serverErrors.messages.${refusal.key}` as MessageKey, { ...refusal.values })}
        </p>
      ) : null}
    </div>
  );
}
