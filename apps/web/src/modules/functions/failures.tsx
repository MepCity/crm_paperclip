"use client";

import type { FunctionRunSummary } from "@crm/core/functions/model";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Named } from "@/modules/automation-rules/types";
import { RunTable } from "./runs";
import { PageTabs, panelClass } from "./shared";

export function Failures({
  orgSlug,
  page,
  runs,
  users,
}: {
  orgSlug: string;
  page: "functions" | "schedules";
  runs: readonly FunctionRunSummary[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const schedules = page === "schedules";
  return (
    <section aria-label={t("functions.failures")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page={page} current="failures" />
      <h2 className="text-xl font-semibold text-text">{t("functions.failures")}</h2>
      <p className="text-md text-text-muted">
        {t(schedules ? "functions.schedule.failuresIntro" : "functions.failuresIntro")}
      </p>
      <RunTable
        orgSlug={orgSlug}
        runs={runs}
        users={users}
        empty={t("functions.failuresEmpty")}
        show={schedules ? { schedule: true, function: true } : { function: true }}
      />
    </section>
  );
}
