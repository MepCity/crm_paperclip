"use client";

import { useCallback, useRef } from "react";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

/**
 * Same as `useUiTranslations`, but the returned function keeps its identity between renders,
 * so it can sit in effect and callback dependencies without re-running them.
 */
export function useStableTranslations() {
  const t = useUiTranslations();
  const latest = useRef(t);
  latest.current = t;
  return useCallback((key: MessageKey, values?: MessageValues) => latest.current(key, values), []);
}
