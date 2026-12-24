"use client";

import Link from "next/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";

const TABS = [
  { id: "Company Details", path: "company-details" },
  { id: "Fiscal Year", path: "fiscal-year" },
  { id: "Domain Mapping" },
  { id: "Business hours", path: "business-hours" },
  { id: "Holidays", path: "holidays" },
  { id: "Currencies", path: "currencies" },
  { id: "Hierarchy Preference", path: "hierarchy" },
] as const satisfies readonly { id: string; path?: string }[];
export type CompanyTab = (typeof TABS)[number]["id"];

/** The tabs of the company settings. A page that does not exist here says so instead of opening. */
export function CompanyTabs({ orgSlug, active }: { orgSlug: string; active: CompanyTab }) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  return (
    <div role="tablist" className="flex gap-8 border-b border-border px-6">
      {TABS.map((tab) => {
        const selected = tab.id === active;
        if ("path" in tab && !selected)
          return (
            <Link
              key={tab.id}
              role="tab"
              aria-selected={false}
              href={`/crm/${orgSlug}/settings/${tab.path}`}
              className="py-4 text-md text-text-muted hover:text-text"
            >
              {copy(tab.id)}
            </Link>
          );
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={!selected}
            title={selected ? undefined : t("settings.notAvailable")}
            className={`py-4 text-md ${
              selected
                ? "border-b-2 border-primary font-semibold text-text"
                : "cursor-not-allowed text-text-muted opacity-60"
            }`}
          >
            {copy(tab.id)}
          </button>
        );
      })}
    </div>
  );
}
