import { getWorkCalendar } from "@crm/core";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { listMenuOf } from "@/components/records/list/list-menu";
import { moduleListCustomPath, withSearchParams } from "@/lib/crm-paths";
import { loadWizardDrafts } from "@/server/wizard-drafts";
import { ListPage } from "../late-pages";
import { ScreensOf } from "../module-pages";
import {
  type RouteProps,
  readModuleEntry,
  renderModuleRoute,
  routeSearchParams,
} from "../module-route";
import { prefetchModuleList } from "./list-prefetch";
import { ListWait } from "./list-wait";

const list = (props: RouteProps, kind: "list" | "begin") =>
  renderModuleRoute(
    props,
    kind,
    async ({ route, module, context }) => {
      const { apiName } = module;
      // The menu of these lists has no Drafts row; one appears while the person has a draft.
      const hasDrafts =
        kind === "list" && !listMenuOf(apiName).includes("drafts")
          ? Boolean((await loadWizardDrafts(context, apiName))?.length)
          : false;
      return (
        <Suspense fallback={<ListWait />}>
          <ScreensOf module={apiName}>
            <ListPage
              orgSlug={route.orgSlug}
              viewId={route.viewId}
              currentUserId={context.userId}
              workCalendar={await getWorkCalendar(context.orgId)}
              begin={kind === "begin"}
              hasDrafts={hasDrafts}
            />
          </ScreensOf>
        </Suspense>
      );
    },
    kind === "list" ? prefetchModuleList : undefined,
  );

export const moduleListPage = (props: RouteProps) => list(props, "list");

/** The landing page of a module without records; it leaves once records exist. */
export async function moduleBeginPage(props: RouteProps) {
  const { orgSlug, tab, viewId, empty } = await readModuleEntry(props);
  if (viewId && !empty)
    redirect(
      withSearchParams(
        moduleListCustomPath(orgSlug, tab, viewId),
        routeSearchParams(await props.searchParams),
      ),
    );
  return list(props, "begin");
}
