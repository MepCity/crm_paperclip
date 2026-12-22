import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";

/**
 * Copy for module definition callbacks that run outside a React render (header command menus,
 * confirm dialogs, toasts). The root layout renders `<html lang>` with the interface language, so
 * the browser document carries it; without a document (server, plain unit tests) it is English.
 */
export function documentLanguageText(key: MessageKey, values?: MessageValues): string {
  const language =
    typeof document !== "undefined" && document.documentElement.lang === "tr" ? "tr" : "en";
  return translator(language)(key, values);
}
