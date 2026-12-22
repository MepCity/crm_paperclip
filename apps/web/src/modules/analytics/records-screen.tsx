"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { ReportTable } from "@/modules/reports/report-table";
import { componentTitle } from "./labels";
import { dashboardPath } from "./paths";
import type { RecordsResult } from "./port";

/** The records behind one element of a dashboard. */
export function RecordsScreen({
  orgSlug,
  dashboardId,
  readyMade,
  component,
  result,
}: {
  orgSlug: string;
  dashboardId: string;
  readyMade: boolean;
  component: DashboardComponent;
  result: RecordsResult;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const screen = resolveModuleScreenByApiName(result.module);
  return (
    <section aria-label={t("dashboards.records.title")} className="min-h-full bg-bg text-text">
      <header className="flex items-center gap-3 border-b border-border bg-surface p-3">
        <Link
          href={dashboardPath(orgSlug, dashboardId)}
          aria-label={t("dashboards.records.back")}
          variant="icon"
        >
          <Icons.arrowLeft className="size-4" aria-hidden />
        </Link>
        <h1 className="truncate text-xl font-semibold">
          {componentTitle(component.title, readyMade, t)}
        </h1>
      </header>
      <p className="p-3">
        {t("reports.records", { count: formatNumber(result.rowCount, format) })}
      </p>
      <ReportTable
        result={result}
        {...(screen ? { rowHref: (id: string) => moduleRecordPath(orgSlug, screen.tab, id) } : {})}
      />
    </section>
  );
}
