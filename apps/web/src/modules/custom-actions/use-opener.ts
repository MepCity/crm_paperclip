"use client";

import { isAppError } from "@crm/core/errors";
import { useRef } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { openAddress } from "./open-address";

/** Opens the address of a link or button; a second click while the first is asked does nothing. */
export function useOpener() {
  const t = useUiTranslations();
  const asking = useRef(false);
  return async (opensTab: boolean, ask: () => Promise<string>) => {
    if (asking.current) return;
    asking.current = true;
    try {
      await openAddress(ask, {
        opensTab,
        texts: {
          failed: t("customActions.open.failed"),
          blocked: t("customActions.open.blocked"),
          reason: (error) => (isAppError(error) ? error.message : null),
        },
      });
    } finally {
      asking.current = false;
    }
  };
}
