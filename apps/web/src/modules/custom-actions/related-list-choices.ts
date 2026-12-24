"use client";

import { useMemo } from "react";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { standardLists } from "@/modules/standard-lists";

/** The related lists of a module's record page, as its settings offer them. */
export function useRelatedListChoices(module: string): { id: string; label: string }[] {
  const adapter = useMetadataDisplayAdapter();
  return useMemo(
    () =>
      standardLists(module).map(({ id, title }) => ({
        id,
        label: adapter.getRelatedListTitle(id, title),
      })),
    [module, adapter],
  );
}
