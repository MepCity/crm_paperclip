"use client";

import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";

const TABS = {
  list: { path: "", textKey: "approvals.setup.review.title" },
  reasons: { path: "/reasons", textKey: "approvals.reasons.title" },
  analysis: { path: "/analysis", textKey: "approvals.analysis.tab" },
} as const;
type Tab = keyof typeof TABS;

/** The list of review processes, the reasons for a rejection and what the processes did. */
export function ReviewTabs({ orgSlug, current }: { orgSlug: string; current: Tab }) {
  const t = useUiTranslations();
  const base = `/crm/${orgSlug}/settings/review-processes`;
  return (
    <nav
      aria-label={t("approvals.analysis.tabs")}
      className="flex gap-6 border-b border-border text-md"
    >
      {(Object.keys(TABS) as Tab[]).map((tab) => (
        <Link
          key={tab}
          href={`${base}${TABS[tab].path}`}
          aria-current={tab === current ? "page" : undefined}
          className={
            tab === current
              ? "border-b-2 border-primary pb-2 font-semibold text-text"
              : "pb-2 text-text-muted"
          }
        >
          {t(TABS[tab].textKey)}
        </Link>
      ))}
    </nav>
  );
}
