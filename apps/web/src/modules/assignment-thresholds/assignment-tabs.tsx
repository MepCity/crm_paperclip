"use client";

import { useUiTranslations } from "@/i18n/client-provider";
import { PageLinks } from "@/modules/automation-rules/list-parts";

/** The pages of assignment settings; the one that learns by itself is not available. */
export function AssignmentTabs({
  orgSlug,
  current,
}: {
  orgSlug: string;
  current: "rules" | "thresholds";
}) {
  const t = useUiTranslations();
  const base = `/crm/${orgSlug}/settings/assignment-`;
  return (
    <PageLinks
      label={t("modules.assignment.settings")}
      current={current}
      atCardEdge
      pages={[
        { id: "rules", label: t("thresholds.rulesTab"), href: `${base}rules` },
        { id: "thresholds", label: t("thresholds.thresholdsTab"), href: `${base}thresholds` },
        { id: "zia", label: t("thresholds.ziaTab") },
      ]}
    />
  );
}
