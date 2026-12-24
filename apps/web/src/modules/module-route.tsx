import { getWorkCalendar, type OrgContext } from "@crm/core";
import { ForbiddenError, NotFoundError, RecordDeletedError } from "@crm/core/errors";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { listMenuOf } from "@/components/records/list/list-menu";
import { isMassTool } from "@/components/records/list/mass-tools";
import { supportsPrint } from "@/components/records/print/print-modules";
import { isWebformUsageSupported } from "@/components/records/webforms/webform-modules";
import { RecordDeletedMessage } from "@/components/shell/not-found-message";
import { PageTitle } from "@/components/shell/page-title";
import type { MessageKey } from "@/i18n/catalogs";
import { renamedModules } from "@/i18n/module-names";
import { shownModuleNames } from "@/i18n/name-translations";
import { requestLanguage } from "@/i18n/request";
import { requireOwnModule } from "@/lib/access/own-module";
import { moduleListCustomPath, moduleTabPath } from "@/lib/crm-paths";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { shownTranslations } from "@/server/translations/names";
import { loadWizardDrafts, loadWizardUse } from "@/server/wizards";
import { resolveCreatePrefillParams } from "./create-prefill-params";
import { ModuleRouteClient, type ModuleRouteKind } from "./module-route-client";
import { resolveModuleScreen } from "./registry";
import "@/components/records/list/module-list-page.css";

export interface ModuleRouteParams {
  orgSlug: string;
  moduleTab: string;
  viewId?: string;
  recordId?: string;
  splitId?: string;
}

type RouteProps = {
  params: Promise<ModuleRouteParams>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function requireModuleScreen(tab: string) {
  const definition = resolveModuleScreen(tab);
  if (!definition) notFound();
  return definition;
}

/** The context of the page and the screens of its module, which the organization must have. */
export async function requireModulePage({ orgSlug, moduleTab }: ModuleRouteParams) {
  const definition = requireModuleScreen(moduleTab);
  const context = await requireOrgContext(orgSlug);
  await requireOwnModule(context, definition.apiName);
  return { definition, context };
}

/** Catalog key of a module page's tab title: the module's plural name. */
export function moduleTitleKey(apiName: string): MessageKey {
  return `metadata.modules.${apiName}.plural` as MessageKey;
}

/** The plural the organization gave a module, or its translation; undefined while it has the built-in one. */
export async function ownModulePlural(
  org: OrgContext,
  module: string,
): Promise<string | undefined> {
  const customization = fixtureCustomizationPort();
  await customization.open(org.orgId);
  return shownModuleNames(
    renamedModules(customization.moduleNames(org.orgId)),
    await shownTranslations(org, await requestLanguage()),
  )?.[module]?.plural;
}

export async function modulePageMetadata({ params }: RouteProps) {
  const { definition, context: org } = await requireModulePage(await params);
  const own = await ownModulePlural(org, definition.apiName);
  if (own) return { title: own };
  return titleMetadata(moduleTitleKey(definition.apiName), definition.pageTitle)();
}

/**
 * Turns a missing record or view into a real 404 response. It has to run before the page
 * streams anything, so no `loading.tsx` may sit above the module routes. A forbidden read is
 * left to the client screen, which draws the access message.
 */
async function requireExisting(read: () => Promise<unknown>) {
  try {
    await read();
  } catch (error) {
    if (error instanceof RecordDeletedError) throw error;
    if (error instanceof NotFoundError) notFound();
    if (!(error instanceof ForbiddenError)) throw error;
  }
}

/** As `requireExisting`, but a deleted record this reader knew is answered instead of a 404. */
async function requireRecord(read: () => Promise<unknown>) {
  try {
    await requireExisting(read);
  } catch (error) {
    if (error instanceof RecordDeletedError) return error;
    throw error;
  }
}

/** The view and record count a bare module address resolves to. */
async function readModuleEntry(props: RouteProps) {
  const { orgSlug } = await props.params;
  const { definition, context } = await requireModulePage(await props.params);
  const records = getRecordService(context);
  try {
    const views = await records.listViews(definition.apiName);
    const viewId = (views.find((view) => view.isDefault) ?? views[0])?.id;
    if (!viewId) return { orgSlug, tab: definition.tab, viewId: null, empty: false };
    const empty = (await records.count(definition.apiName, { viewId })) === 0;
    return { orgSlug, tab: definition.tab, viewId, empty };
  } catch (error) {
    if (!(error instanceof ForbiddenError)) throw error;
    return { orgSlug, tab: definition.tab, viewId: null, empty: false };
  }
}

/** `/tab/<Module>` opens the default view, or the begin page of a module without records. */
export async function moduleIndexPage(props: RouteProps): Promise<never> {
  const { orgSlug, tab, viewId, empty } = await readModuleEntry(props);
  if (!viewId) redirect(moduleTabPath(orgSlug, tab, "list"));
  redirect(
    empty ? moduleTabPath(orgSlug, tab, "begin") : moduleListCustomPath(orgSlug, tab, viewId),
  );
}

/** The landing page of a module without records; it leaves once records exist. */
export async function moduleBeginPage(props: RouteProps) {
  const { orgSlug, tab, viewId, empty } = await readModuleEntry(props);
  if (viewId && !empty) redirect(moduleListCustomPath(orgSlug, tab, viewId));
  return renderModuleRoute(props, "begin");
}

async function renderModuleRoute(props: RouteProps, kind: ModuleRouteKind) {
  const route = await props.params;
  const definition = requireModuleScreen(route.moduleTab);
  if ((kind === "detail" || kind === "merge" || kind === "convert") && route.recordId === "create")
    notFound();
  if (kind === "convert" && definition.apiName !== "Leads") notFound();
  if (kind === "submissions" && !isWebformUsageSupported(definition.apiName)) notFound();
  if ((kind === "print" || kind === "print-list") && !supportsPrint(definition.apiName)) notFound();
  const printViewId =
    kind === "print-list" && props.searchParams ? (await props.searchParams).viewId : undefined;
  const { context } = await requireModulePage(route);
  const { recordId, viewId } = route;
  if (recordId) {
    const deleted = await requireRecord(() =>
      getRecordService(context).get(definition.apiName, recordId),
    );
    if (deleted)
      return (
        <div className="p-6 text-text">
          <PageTitle title={definition.pageTitle} />
          <RecordDeletedMessage restorable={deleted.restorable} />
        </div>
      );
  }
  if (viewId)
    await requireExisting(() => getRecordService(context).getView(definition.apiName, viewId));
  const createPrefill =
    kind === "create" && props.searchParams
      ? await resolveCreatePrefillParams(
          getRecordService(context),
          definition.apiName,
          await props.searchParams,
        )
      : undefined;
  const query = (await props.searchParams) ?? {};
  const massTool = kind === "mass-tools" && isMassTool(query.type) ? query.type : undefined;
  if (kind === "mass-tools" && !massTool) notFound();
  const wizards =
    kind === "create" || kind === "edit"
      ? await loadWizardUse(context, definition.apiName, recordId, query)
      : undefined;
  // The menu of these lists has no Drafts row; one appears while the person has a draft.
  const hasDrafts =
    kind === "list" && !listMenuOf(definition.apiName).includes("drafts")
      ? Boolean((await loadWizardDrafts(context, definition.apiName))?.length)
      : false;
  const client = (
    <ModuleRouteClient
      {...route}
      viewId={typeof printViewId === "string" ? printViewId : route.viewId}
      kind={kind}
      massTool={massTool}
      currentUserId={context.userId}
      createPrefill={createPrefill}
      wizards={wizards}
      hasDrafts={hasDrafts}
      drafts={kind === "drafts" ? await loadWizardDrafts(context, definition.apiName) : undefined}
      workCalendar={
        kind === "list" || kind === "begin" ? await getWorkCalendar(context.orgId) : undefined
      }
    />
  );
  return (
    <>
      <PageTitle title={definition.pageTitle} />
      {kind === "list" || kind === "begin" || kind === "deduplicate" || kind === "print-list" ? (
        <Suspense fallback={<div className="module-list-page min-h-full" aria-hidden="true" />}>
          {client}
        </Suspense>
      ) : (
        client
      )}
    </>
  );
}

export const moduleListPage = (props: RouteProps) => renderModuleRoute(props, "list");
export const moduleDetailPage = (props: RouteProps) => renderModuleRoute(props, "detail");
export const moduleCreatePage = (props: RouteProps) => renderModuleRoute(props, "create");
export const moduleEditPage = (props: RouteProps) => renderModuleRoute(props, "edit");
export const moduleClonePage = (props: RouteProps) => renderModuleRoute(props, "clone");
export const moduleConvertPage = (props: RouteProps) => renderModuleRoute(props, "convert");
export const moduleMergePage = (props: RouteProps) => renderModuleRoute(props, "merge");
export const moduleDeduplicatePage = (props: RouteProps) => renderModuleRoute(props, "deduplicate");
export const moduleViewCreatePage = (props: RouteProps) => renderModuleRoute(props, "view-create");
export const moduleViewEditPage = (props: RouteProps) => renderModuleRoute(props, "view-edit");
export const moduleViewClonePage = (props: RouteProps) => renderModuleRoute(props, "view-clone");
export const moduleViewsManagePage = (props: RouteProps) =>
  renderModuleRoute(props, "views-manage");
export const moduleMassToolsPage = (props: RouteProps) => renderModuleRoute(props, "mass-tools");
export const moduleSplitCreatePage = (props: RouteProps) =>
  renderModuleRoute(props, "split-create");
export const moduleSplitEditPage = (props: RouteProps) => renderModuleRoute(props, "split-edit");
export const moduleTagsPage = (props: RouteProps) => renderModuleRoute(props, "tags");
export const moduleDraftsPage = (props: RouteProps) => renderModuleRoute(props, "drafts");
export const moduleSubmissionsPage = (props: RouteProps) => renderModuleRoute(props, "submissions");
export const moduleRecordPrintPage = (props: RouteProps) => renderModuleRoute(props, "print");
export const moduleListPrintPage = (props: RouteProps) => renderModuleRoute(props, "print-list");
