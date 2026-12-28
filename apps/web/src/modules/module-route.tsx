import type { OrgContext } from "@crm/core";
import { ForbiddenError, NotFoundError, RecordDeletedError } from "@crm/core/errors";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { isMadeModule } from "@crm/core/records/made-modules";
import type { DehydratedState } from "@tanstack/react-query";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { RecordDeletedMessage } from "@/components/shell/not-found-message";
import { PageTitle } from "@/components/shell/page-title";
import type { MessageKey } from "@/i18n/catalogs";
import { renamedModules } from "@/i18n/module-names";
import { shownModuleNames } from "@/i18n/name-translations";
import { requestLanguage } from "@/i18n/request";
import { forOwnScreen } from "@/lib/access/channel";
import { requireOwnModule } from "@/lib/access/own-module";
import { assertPageRead } from "@/lib/api/page-record-service";
import { operations } from "@/lib/api/wire/operations";
import {
  moduleListCustomPath,
  moduleTabPath,
  routeSearchParams,
  withSearchParams,
} from "@/lib/crm-paths";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { shownTranslations } from "@/server/translations/shown-names";
import { type ModuleEntry, moduleEntryByTab } from "./directory";
import { ModuleRouteClient, type ModuleRouteKind } from "./module-route-client";

export interface ModuleRouteParams {
  orgSlug: string;
  moduleTab: string;
  viewId?: string;
  recordId?: string;
  splitId?: string;
}

export type RouteProps = {
  params: Promise<ModuleRouteParams>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function requireModuleEntry(tab: string) {
  const definition = moduleEntryByTab(tab);
  if (!definition) notFound();
  return definition;
}

/** The context of the page and the names of its module, which the organization must have. */
export async function requireModulePage({ orgSlug, moduleTab }: ModuleRouteParams) {
  const definition = requireModuleEntry(moduleTab);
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
  if (isMadeModule(definition.apiName)) {
    try {
      await assertPageRead(org, operations.bulk, { module: definition.apiName });
    } catch (error) {
      if (error instanceof ForbiddenError) return titleMetadata("common.accessDeniedTitle")();
      throw error;
    }
  }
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
export async function readModuleEntry(props: RouteProps) {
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
  const query = routeSearchParams(await props.searchParams);
  if (!viewId) redirect(withSearchParams(moduleTabPath(orgSlug, tab, "list"), query));
  const path = empty
    ? moduleTabPath(orgSlug, tab, "begin")
    : moduleListCustomPath(orgSlug, tab, viewId);
  redirect(withSearchParams(path, query));
}

/** What a page of a module knows once it may be drawn. */
export interface ModulePage {
  route: ModuleRouteParams;
  module: ModuleEntry;
  context: OrgContext;
  query: Record<string, string | string[] | undefined>;
}

/**
 * Checks a page of a module and draws it. Each caller in `routes/` supplies its own screen.
 * The browser loads the client code of everything a page reaches (`page-code.test.ts`).
 */
export async function renderModuleRoute(
  props: RouteProps,
  kind: ModuleRouteKind,
  draw: (page: ModulePage) => ReactNode | Promise<ReactNode>,
  prefetch?: (page: ModulePage) => Promise<DehydratedState | undefined>,
) {
  const route = await props.params;
  const { definition: module, context } = await requireModulePage(route);
  const { recordId, viewId } = route;
  const page = { route, module, context, query: (await props.searchParams) ?? {} };
  const request = prefetch ? { headers: await headers() } : undefined;
  const readAhead = request && forOwnScreen(request) ? prefetch : undefined;
  let state: DehydratedState | Promise<DehydratedState | undefined> | undefined;
  let deleted: RecordDeletedError | undefined;
  if (readAhead) {
    try {
      if (request?.headers.get("rsc") === "1") {
        // Keep real 404s before the first byte. The client can show the route shell
        // while the remaining data comes over the same Flight response.
        if (recordId) await getRecordService(context).get(module.apiName, recordId);
        if (viewId) await getRecordService(context).getView(module.apiName, viewId);
        state = readAhead(page).catch(() => undefined);
      } else {
        state = await readAhead(page);
      }
    } catch (error) {
      if (error instanceof RecordDeletedError) deleted = error;
      else if (error instanceof NotFoundError) notFound();
      // A refused or failed read goes through the existing client load and error handling.
    }
  } else if (recordId) {
    deleted = await requireRecord(() => getRecordService(context).get(module.apiName, recordId));
  }
  if (deleted)
    return (
      <div className="p-6 text-text">
        <PageTitle title={module.pageTitle} />
        <RecordDeletedMessage restorable={deleted.restorable} />
      </div>
    );
  if (viewId && !readAhead)
    await requireExisting(() => getRecordService(context).getView(module.apiName, viewId));
  return (
    <ModuleRouteClient
      module={module.apiName}
      kind={kind}
      orgSlug={route.orgSlug}
      recordId={recordId}
      hydration={state ? { state, renderedAt: Date.now() } : undefined}
    >
      <PageTitle title={module.pageTitle} />
      {await draw(page)}
    </ModuleRouteClient>
  );
}
