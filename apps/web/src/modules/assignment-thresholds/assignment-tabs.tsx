"use client";

import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";

/** The two pages of assignment settings. */
export function AssignmentTabs({
  orgSlug,
  current,
}: {
  orgSlug: string;
  current: "rules" | "thresholds";
}) {
  const t = useUiTranslations();
  return (
    <nav
      aria-label={t("modules.assignment.settings")}
      className="flex gap-6 border-b border-border text-md"
    >
      {(["rules", "thresholds"] as const).map((tab) => (
        <Link
          key={tab}
          href={`/crm/${orgSlug}/settings/assignment-${tab}`}
          aria-current={tab === current ? "page" : undefined}
          className={
            tab === current
              ? "border-b-2 border-primary pb-2 font-semibold text-text"
              : "pb-2 text-text-muted"
          }
        >
          {t(tab === "rules" ? "thresholds.rulesTab" : "thresholds.thresholdsTab")}
        </Link>
      ))}
    </nav>
  );
}
