"use client";

import { Link } from "@/components/ui/link";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { setupCategories } from "@/modules/setup/setup-data";

const TABS =
  setupCategories.flatMap(({ items }) => items).find(({ id }) => id === "modules-and-fields")
    ?.pages ?? [];

/** The five tabs of Modules and Fields, the same on each of its pages. */
export function ModuleTabs({ orgSlug, current }: { orgSlug: string; current: string }) {
  const t = useUiTranslations();
  return (
    <nav
      data-settings-tabs
      aria-label={t("setup.items.modules-and-fields")}
      className="flex flex-wrap gap-8 border-b border-border text-md"
    >
      {TABS.map(({ id, path }) => (
        <Link
          key={id}
          href={`/crm/${orgSlug}/settings/${path}`}
          aria-current={id === current ? "page" : undefined}
          className={`py-3 ${id === current ? "border-b-2 border-primary font-semibold text-text" : "text-text-muted hover:text-text"}`}
        >
          {t(`setup.pages.${id}` as MessageKey)}
        </Link>
      ))}
    </nav>
  );
}
