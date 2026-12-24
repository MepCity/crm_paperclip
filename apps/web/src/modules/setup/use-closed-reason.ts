"use client";

import { isSettingsPageAllowed } from "@/components/shell/nav";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access/permissions";
import type { SetupLinkItem } from "./setup-data";

/** Why an entry of the settings list does not open for this viewer, or null when it does. */
export function useClosedReason(): (item: SetupLinkItem) => string | null {
  const t = useUiTranslations();
  const permissions = usePermissions();
  return (item) => {
    if (!item.href || item.disabled) return t("setup.screen.notConfigured");
    return isSettingsPageAllowed(item.id, permissions) ? null : t("setup.screen.noPermission");
  };
}
