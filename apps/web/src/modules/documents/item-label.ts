"use client";

import { useCallback } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

const ATTACHMENTS_FOLDER = /^my-\w+-[A-Za-z0-9-]+-attachments$/;
const MODULE_FOLDER = /^my-(\w+)$/;

/** Built-in folders and module names use the reader's language. */
export function useDocumentName(): (item: { id: string; name: string }) => string {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  return useCallback(
    ({ id, name }) => {
      if (id === "my") return t("modules.documents.myFolders");
      if (id === "shared") return t("modules.documents.sharedWithMe");
      if (id === "trash") return t("modules.documents.trash");
      if (ATTACHMENTS_FOLDER.test(id)) return t("modules.documents.attachmentsFolder");
      const module = MODULE_FOLDER.exec(id)?.[1];
      return module ? display.getModulePlural(module, name) : name;
    },
    [display, t],
  );
}
