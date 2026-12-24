"use client";

import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

/** Pages that hold items but are entries of the main menu. */
const OUTSIDE_SETUP: Readonly<Record<string, MessageKey>> = {
  reports: "shell.reports",
  dashboards: "shell.analytics",
  abm: "shell.abm",
};

/** The name of a settings page as the settings menu shows it. */
export function usePageName(): (page: string) => string {
  const t = useUiTranslations();
  return (page) => t(OUTSIDE_SETUP[page] ?? (`setup.items.${page}` as MessageKey));
}
