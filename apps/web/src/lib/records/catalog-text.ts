"use client";

import { useMemo } from "react";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

type Tree = { [key: string]: string | Tree };

let index: Map<string, MessageKey> | null = null;

/** English catalog text to its first key; ICU messages with arguments are left out. */
function catalogIndex(): Map<string, MessageKey> {
  if (index) return index;
  const built = new Map<string, MessageKey>();
  const walk = (tree: Tree, prefix: string) => {
    for (const [key, value] of Object.entries(tree)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (typeof value === "string") {
        if (!value.includes("{") && !built.has(value)) built.set(value, path as MessageKey);
      } else walk(value, path);
    }
  };
  walk(english as unknown as Tree, "");
  index = built;
  return built;
}

/**
 * Translates text that module configs hold as English catalog values (e.g.
 * `english.commerce.quotes.emptyHeading`); any other text is returned unchanged.
 */
export function useCatalogText() {
  const t = useUiTranslations();
  // Stable until the language changes, so it can sit in effect and memo dependencies.
  return useMemo(
    () =>
      (text: string): string => {
        const key = catalogIndex().get(text);
        return key ? t(key) : text;
      },
    [t],
  );
}
