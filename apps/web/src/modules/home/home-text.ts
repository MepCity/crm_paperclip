import type { HomeComponent, ReadyHomePage, ReadyList } from "@crm/core/home-pages/model";
import { READY_HOME_PAGES, READY_LISTS } from "@crm/core/home-pages/model";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import type { MetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { componentTitle } from "@/modules/analytics/labels";
import { READY_TITLES } from "@/modules/analytics/ready-made";
import { currentReportId, readyTexts } from "@/modules/reports/ready-made";
import { reportTitle } from "@/modules/reports/report-paths";
import type { HomeResult } from "./port";

type Translate = (key: MessageKey, values?: MessageValues) => string;

/** Built pages keep the name they were given; ready-made ones speak the interface language. */
export const homePageName = (
  page: { id: string; name: string | null },
  t: Translate,
  userName = "",
): string =>
  READY_HOME_PAGES.some((id) => id === page.id)
    ? t(`homePages.${page.id as ReadyHomePage}`, { name: userName })
    : (page.name ?? "");

/** The title a person gave the component, else the name of what it shows. */
export function homeComponentTitle(
  component: HomeComponent,
  result: HomeResult | undefined,
  t: Translate,
  display: MetadataDisplayAdapter,
): string {
  if (component.title) return component.title;
  if (component.kind === "dashboard" && result?.state === "dashboard")
    return componentTitle(result.component.title, t);
  if (component.kind === "dashboard" && READY_TITLES.has(component.componentId))
    return componentTitle(component.componentId, t);
  if (component.kind === "view" && READY_LISTS.some((id) => id === component.id))
    return t(`homePages.lists.${component.id as ReadyList}`);
  if (result?.state === "records") return display.getNamedLabel(result.name, !result.systemDefined);
  if (result?.state === "kiosk" || result?.state === "widget") return result.title;
  if (component.kind === "report" && result?.state === "report") {
    const { table } = result;
    const id = currentReportId(component.reportId);
    const ready = table.systemReport ? readyTexts(id, table) : undefined;
    return reportTitle({ id, name: table.name, ...(ready ? { ready } : {}) }, t);
  }
  return t(`homePages.kinds.${component.kind}`);
}
