"use client";

import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

/** Inline translated text for JSX children, e.g. `<UiText k="records.utilities.loading" />`. */
export function UiText({ k, values }: { k: MessageKey; values?: MessageValues }) {
  const t = useUiTranslations();
  return <>{t(k, values)}</>;
}
