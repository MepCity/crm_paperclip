"use client";

import { useCallback } from "react";
import { useUiTranslations } from "@/i18n/client-provider";

const ATTACHMENTS_FOLDER = /^my-\w+-[A-Za-z0-9-]+-attachments$/;

/** Names of the built-in folders in the reader's language; module folders keep their own names. */
export function useDocumentName(): (item: { id: string; name: string }) => string {
  const t = useUiTranslations();
  return useCallback(
    ({ id, name }) => {
      if (id === "my") return t("modules.documents.myFolders");
      if (id === "shared") return t("modules.documents.sharedWithMe");
      if (id === "trash") return t("modules.documents.trash");
      if (ATTACHMENTS_FOLDER.test(id)) return t("modules.documents.attachmentsFolder");
      return name;
    },
    [t],
  );
}
