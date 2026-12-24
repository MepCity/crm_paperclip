"use client";

import type { ReactNode } from "react";
import { Link } from "@/components/ui/link";
import { panelClass } from "@/modules/functions/shared";
import { useLiveNumbers } from "@/modules/motivator/shared";
import { useAudience, useWords } from "./audience";
import { areaPath, type IncentiveTab } from "./tabs";

/** The frame of the area with the tabs the viewer has. */
export function IncentivesFrame({
  orgSlug,
  tab,
  tabs,
  approvals,
  children,
}: {
  orgSlug: string;
  tab: IncentiveTab;
  tabs: readonly IncentiveTab[];
  approvals: number;
  children: ReactNode;
}) {
  const t = useWords();
  const area = areaPath(orgSlug, useAudience());
  useLiveNumbers();
  return (
    <section aria-label={t("incentives.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("incentives.title")}</h2>
      <nav
        aria-label={t("incentives.title")}
        className="flex flex-wrap gap-6 border-b border-border text-md"
      >
        {tabs.map((one) => (
          <Link
            key={one}
            href={`${area}?tab=${one}`}
            aria-current={one === tab ? "page" : undefined}
            className={
              one === tab
                ? "border-b-2 border-primary pb-2 font-semibold text-text"
                : "pb-2 text-text-muted"
            }
          >
            {t(`incentives.tabs.${one}`, { count: approvals })}
          </Link>
        ))}
      </nav>
      <div className="space-y-8">{children}</div>
    </section>
  );
}
