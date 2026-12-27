"use client";

import {
  type HomeActivities,
  type HomeComponent,
  MANAGER_HOME_DASHBOARD,
} from "@crm/core/home-pages/model";
import dynamic from "next/dynamic";
import { NoteContent } from "@/components/records/notes/note-content";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { CardLoadingBars } from "@/modules/analytics/chart-parts";
import { ComponentView } from "@/modules/analytics/component-view";
import { dashboardPath, recordsPath } from "@/modules/analytics/paths";
import { WidgetFrame } from "@/modules/client-code/widget-frame";
import { EMAIL_BODY_CLASS } from "@/modules/emails/rich-text-editor";
import { startKiosk } from "@/modules/kiosks/run-api";
import { useKiosk } from "@/modules/kiosks/run-dialog";
import { ChartDrawing } from "@/modules/reports/report-chart";
import { reportPath } from "@/modules/reports/report-paths";
import { ReportTable } from "@/modules/reports/report-table";
import { Activities } from "./activities";
import { ListCard, type ListSetup } from "./list-card";
import type { HomeResult } from "./port";

const QueryResultTable = dynamic(() =>
  import("@/modules/developer/query-result").then((module) => module.QueryResultTable),
);

const LINK = "text-sm text-primary hover:underline";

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
  onRefresh,
  list = null,
  editing,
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
  onRefresh(): void;
  /** How the person set up this list. */
  list?: ListSetup | null;
  /** The page is being built: records are only shown. */
  editing: boolean;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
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
    return failed ? (
      <p role="alert" className="m-auto text-center text-sm text-text-muted">
        {t("homePages.unavailable.failed")}
      </p>
    ) : (
      <CardLoadingBars />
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
            home
            component={result.component}
            result={result.result}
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
        <ListCard
          // Another view, module or page size starts from its first page again.
          key={`${result.table.module} ${result.viewId} ${list?.value.perPage}`}
          orgSlug={orgSlug}
          component={component}
          result={result}
          title={title}
          actions={!editing}
          setup={editing ? null : list}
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
                {...(result.table.fixed
                  ? {}
                  : { rowHref: (id) => moduleRecordPath(orgSlug, result.table.module, id) })}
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
        <Activities
          orgSlug={orgSlug}
          result={result}
          chosen={activities}
          onChoose={onActivities}
          onRefresh={onRefresh}
        />
      );
    case "widget":
      return (
        <WidgetFrame
          orgSlug={orgSlug}
          widgetId={result.widgetId}
          language={language}
          place={{ kind: "home" }}
        />
      );
    case "query":
      return <QueryResultTable result={result.result} users={[]} />;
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
