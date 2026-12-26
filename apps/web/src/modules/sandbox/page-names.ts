"use client";

import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

/** Pages that hold items but are no entries of their own in the settings menu. */
const OUTSIDE_SETUP: Readonly<Record<string, MessageKey>> = {
  "path-finder": "modules.journeys.list.pathFinderTab",
  reports: "shell.reports",
  dashboards: "shell.analytics",
  abm: "shell.abm",
  "team-selling": "setup.pages.team-selling",
  currencies: "setup.pages.currencies",
  taxes: "shell.taxes",
};

/** The name of a settings page as the settings menu shows it. */
export function usePageName(): (page: string) => string {
  const t = useUiTranslations();
  return (page) => t(OUTSIDE_SETUP[page] ?? (`setup.items.${page}` as MessageKey));
}
