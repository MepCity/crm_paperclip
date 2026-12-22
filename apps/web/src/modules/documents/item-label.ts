"use client";

import { useCallback } from "react";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

/** Names of the built-in folders in the reader's language; every other name is shown as typed. */
export function useDocumentName(): (item: { id: string; name: string }) => string {
  const t = useUiTranslations();
  return useCallback(
    ({ id, name }) => {
      if (id === "my") return t("modules.documents.myFolders");
      if (id === "shared") return t("modules.documents.sharedWithMe");
      if (id === "trash") return t("modules.documents.trash");
      const module = /^my-([A-Za-z]+)$/.exec(id)?.[1];
      if (module && Object.hasOwn(english.metadata.modules, module)) {
        return t(`metadata.modules.${module}.plural` as MessageKey);
      }
      return name;
    },
    [t],
  );
}
