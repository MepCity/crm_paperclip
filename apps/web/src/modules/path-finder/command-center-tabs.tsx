"use client";

import { useUiTranslations } from "@/i18n/client-provider";
import { PageLinks } from "@/modules/automation-rules/list-parts";

export function CommandCenterTabs({
  orgSlug,
  current,
  showPathFinder = true,
}: {
  orgSlug: string;
  current: "path-finder" | "journey-builder";
  showPathFinder?: boolean;
}) {
  const t = useUiTranslations();
  const base = `/crm/${orgSlug}/settings/commandcenter`;
  return (
    <PageLinks
      label={t("modules.pathFinder.group")}
      current={current}
      pages={[
        ...(showPathFinder
          ? [
              {
                id: "path-finder",
                label: t("modules.journeys.list.pathFinderTab"),
                href: `${base}/path-finder`,
              },
            ]
          : []),
        {
          id: "journey-builder",
          label: t("modules.journeys.list.journeyBuilderTab"),
          href: `${base}/journey-builder`,
        },
      ]}
    />
  );
}
