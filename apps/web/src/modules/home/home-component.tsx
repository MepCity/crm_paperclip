"use client";

import { formatNumber } from "@crm/core/format";
import {
  type HomeActivities,
  type HomeComponent,
  MANAGER_HOME_DASHBOARD,
} from "@crm/core/home-pages/model";
import type { ReactNode } from "react";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { NoteContent } from "@/components/records/notes/note-content";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleListCustomPath, moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { ComponentView } from "@/modules/analytics/component-view";
import { dashboardPath, recordsPath } from "@/modules/analytics/paths";
import { EMAIL_BODY_CLASS } from "@/modules/emails/rich-text-editor";
import { startKiosk } from "@/modules/kiosks/run-api";
import { useKiosk } from "@/modules/kiosks/run-dialog";
import type { ReportResult } from "@/modules/reports/port";
import { ChartDrawing } from "@/modules/reports/report-chart";
import { reportPath } from "@/modules/reports/report-paths";
import { ReportTable, useReportPresenter } from "@/modules/reports/report-table";
import { Activities } from "./activities";
import type { HomeResult } from "./port";

const LINK = "text-sm text-primary hover:underline";

/** The first records of a list; the first cell opens the record. */
function RecordRows({
  orgSlug,
  result,
  label,
  footer,
}: {
  orgSlug: string;
  result: ReportResult;
  label: string;
  footer?: ReactNode;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useReportPresenter(result);
  const { columns, rows, rowCount } = result;
  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto">
        {rows.length ? (
          <table className="w-full border-collapse text-left text-sm" aria-label={label}>
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-border">
                {columns.map((column) => (
                  <th
                    key={column.field?.apiName ?? column.label}
                    scope="col"
                    className="whitespace-nowrap px-2 py-1.5 font-semibold text-text-muted"
                  >
                    {presenter.columnLabel(column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-border last:border-b-0">
                  {row.values.map((value, index) => {
                    const field = columns[index]?.field ?? null;
                    const text =
                      presenter.cell(field, value, row.currencies?.[index]) || EMPTY_FIELD_DISPLAY;
                    return (
                      <td
                        key={field?.apiName ?? columns[index]?.label}
                        className="max-w-60 truncate px-2 py-1.5"
                      >
                        {index === 0 ? (
                          <Link href={moduleRecordPath(orgSlug, result.module, row.id)}>
                            {text}
                          </Link>
                        ) : (
                          text
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="py-6 text-center text-sm text-text-muted">{t("homePages.noRecords")}</p>
        )}
      </div>
      <p className="flex justify-between gap-3 pt-2 text-sm text-text-muted">
        <span>
          {rowCount > 0 &&
            t("homePages.shown", {
              shown: formatNumber(rows.length, format),
              count: formatNumber(rowCount, format),
            })}
        </span>
        {footer}
      </p>
    </>
  );
}

function KioskCard({
  orgSlug,
  placeId,
  title,
  description,
}: {
  orgSlug: string;
  placeId: string;
  title: string;
  description: string;
}) {
  const t = useUiTranslations();
  const { open, busy, dialog } = useKiosk({ orgSlug });
  return (
    <>
      <p className="min-h-0 flex-1 overflow-auto text-sm text-text-muted">{description}</p>
      <div>
        <Button
          size="sm"
          isDisabled={busy}
          aria-label={t("kiosks.openNamed", { name: title })}
          onPress={() =>
            open(title, (fresh) =>
              startKiosk(orgSlug, { from: { kind: "place", id: placeId }, fresh }),
            )
          }
        >
          {t("kiosks.open")}
        </Button>
      </div>
      {dialog}
    </>
  );
}

/** What stands inside the card of one component. */
export function HomeComponentBody({
  orgSlug,
  component,
  result,
  failed,
  title,
  activities,
  onActivities,
}: {
  orgSlug: string;
  component: HomeComponent;
  /** Undefined while it is read. */
  result: HomeResult | undefined;
  /** The whole request failed. */
  failed: boolean;
  title: string;
  activities: HomeActivities;
  onActivities(activities: HomeActivities): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  if (component.kind === "text")
    return (
      <NoteContent
        html={component.html}
        className={`min-h-0 flex-1 overflow-auto break-words ${EMAIL_BODY_CLASS}`}
      />
    );
  if (component.kind === "links")
    return (
      <ul className="min-h-0 flex-1 space-y-2 overflow-auto">
        {component.links.map(({ label, url }) => (
          <li key={`${label} ${url}`}>
            {url.startsWith("/") ? (
              <Link href={url}>{label}</Link>
            ) : (
              <a href={url} target="_blank" rel="noopener noreferrer" className={LINK}>
                {label}
              </a>
            )}
          </li>
        ))}
      </ul>
    );
  if (!result)
    return (
      <p role={failed ? "alert" : "status"} className="m-auto text-center text-sm text-text-muted">
        {t(failed ? "homePages.unavailable.failed" : "dashboards.card.loading")}
      </p>
    );
  switch (result.state) {
    case "unavailable":
      return (
        <p role="alert" className="m-auto px-3 text-center text-sm text-text-muted">
          {t(`homePages.unavailable.${result.reason}`)}
        </p>
      );
    case "dashboard": {
      const { dashboardId } = result;
      return (
        <>
          <ComponentView
            component={result.component}
            result={result.result}
            readyMade={result.readyMade}
            period={result.period}
            link={
              dashboardId === null
                ? null
                : (request) =>
                    recordsPath(orgSlug, dashboardId, {
                      ...request,
                      component: result.component.id,
                      period: result.period,
                    })
            }
          />
          {dashboardId !== null && dashboardId !== MANAGER_HOME_DASHBOARD && (
            <p className="pt-2 text-right">
              <Link href={dashboardPath(orgSlug, dashboardId)}>{t("homePages.openDashboard")}</Link>
            </p>
          )}
        </>
      );
    }
    case "records":
      return (
        <RecordRows
          orgSlug={orgSlug}
          result={result.table}
          label={`${display.getModulePlural(result.table.module)}: ${title}`}
          footer={
            <Link href={moduleListCustomPath(orgSlug, result.table.module, result.viewId)}>
              {t("homePages.openView")}
            </Link>
          }
        />
      );
    case "report":
      return (
        <>
          <div className="flex min-h-0 flex-1 flex-col overflow-auto">
            {result.table.chart ? (
              <ChartDrawing result={result.table} title={title} />
            ) : (
              <ReportTable
                result={result.table}
                rowHref={(id) => moduleRecordPath(orgSlug, result.table.module, id)}
              />
            )}
          </div>
          <p className="pt-2 text-right">
            <Link href={reportPath(orgSlug, component.kind === "report" ? component.reportId : "")}>
              {t("homePages.openReport")}
            </Link>
          </p>
        </>
      );
    case "activities":
      return (
        <Activities orgSlug={orgSlug} result={result} chosen={activities} onChoose={onActivities} />
      );
    case "kiosk":
      return (
        <KioskCard
          orgSlug={orgSlug}
          placeId={component.kind === "kiosk" ? component.placeId : ""}
          title={result.title}
          description={result.description}
        />
      );
  }
}
