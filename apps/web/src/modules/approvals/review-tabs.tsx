"use client";

import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";

/** The list of review processes and what they did. */
export function ReviewTabs({
  orgSlug,
  current,
}: {
  orgSlug: string;
  current: "list" | "analysis";
}) {
  const t = useUiTranslations();
  const base = `/crm/${orgSlug}/settings/review-processes`;
  return (
    <nav
      aria-label={t("approvals.analysis.tabs")}
      className="flex gap-6 border-b border-border text-md"
    >
      {(["list", "analysis"] as const).map((tab) => (
        <Link
          key={tab}
          href={tab === "list" ? base : `${base}/analysis`}
          aria-current={tab === current ? "page" : undefined}
          className={
            tab === current
              ? "border-b-2 border-primary pb-2 font-semibold text-text"
              : "pb-2 text-text-muted"
          }
        >
          {t(tab === "list" ? "approvals.setup.review.title" : "approvals.analysis.tab")}
        </Link>
      ))}
    </nav>
  );
}
