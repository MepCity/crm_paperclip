"use client";

import { deletedWith } from "@crm/core/records/delete-cascade";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

/** Under the question of a delete confirmation: which related records go with the record. */
export function DeleteNote({ module }: { module: string }) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const modules = deletedWith(module);
  if (!modules.length) return null;
  // Notes and attachments are lists of a record rather than modules with a name of their own.
  const label = (name: (typeof modules)[number]) =>
    name === "Notes" || name === "Attachments"
      ? adapter.getRelatedListTitle(name.toLowerCase(), name)
      : adapter.getModulePlural(name);
  return (
    <p className="mb-(--size-confirm-dialog-message-actions-gap) text-md font-normal text-confirm-dialog-body">
      {t("records.detail.deleteNote", {
        modules: modules.map(label).join(", "),
      })}
    </p>
  );
}
