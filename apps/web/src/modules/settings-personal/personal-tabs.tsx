"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUiTranslations } from "@/i18n/client-provider";

const PAGES = ["personal-settings", "accessibility"] as const;

/** The two pages a person sets up for themselves. */
export function PersonalTabs({ current }: { current: (typeof PAGES)[number] }) {
  const t = useUiTranslations();
  const settings = /^\/crm\/[^/]+\/settings/.exec(usePathname() ?? "")?.[0] ?? "";
  return (
    <nav
      data-settings-tabs
      aria-label={t("display.panel.personal")}
      className="flex gap-8 border-b border-border px-6"
    >
      {PAGES.map((page) => (
        <Link
          key={page}
          href={`${settings}/${page}`}
          aria-current={page === current ? "page" : undefined}
          className={
            page === current
              ? "border-b-2 border-primary py-3 text-sm font-semibold"
              : "py-3 text-sm text-text-muted hover:text-primary"
          }
        >
          {t(`setup.pages.${page}`)}
        </Link>
      ))}
    </nav>
  );
}
