import { notFound } from "next/navigation";
import { isMassTool } from "@/components/records/list/mass-tools";
import { ScreensOf } from "../module-pages";
import { type RouteProps, renderModuleRoute } from "../module-route";
import { MassToolsPage, SplitPage, ViewPage, ViewsPage } from "../pages/views";

const view = (props: RouteProps, mode: "create" | "edit" | "clone") =>
  renderModuleRoute(props, `view-${mode}`, ({ route, module }) => (
    <ScreensOf module={module.apiName}>
      <ViewPage orgSlug={route.orgSlug} mode={mode} viewId={route.viewId} />
    </ScreensOf>
  ));

export const moduleViewCreatePage = (props: RouteProps) => view(props, "create");
export const moduleViewEditPage = (props: RouteProps) => view(props, "edit");
export const moduleViewClonePage = (props: RouteProps) => view(props, "clone");

export const moduleViewsManagePage = (props: RouteProps) =>
  renderModuleRoute(props, "views-manage", ({ route, module }) => (
    <ScreensOf module={module.apiName}>
      <ViewsPage orgSlug={route.orgSlug} />
    </ScreensOf>
  ));

const split = (props: RouteProps, kind: "split-create" | "split-edit") =>
  renderModuleRoute(props, kind, ({ route, module }) => (
    <ScreensOf module={module.apiName}>
      <SplitPage orgSlug={route.orgSlug} splitId={route.splitId} />
    </ScreensOf>
  ));

export const moduleSplitCreatePage = (props: RouteProps) => split(props, "split-create");
export const moduleSplitEditPage = (props: RouteProps) => split(props, "split-edit");

export const moduleMassToolsPage = (props: RouteProps) =>
  renderModuleRoute(props, "mass-tools", ({ route, module, query }) => {
    if (!isMassTool(query.type)) notFound();
    return (
      <ScreensOf module={module.apiName}>
        <MassToolsPage orgSlug={route.orgSlug} massTool={query.type} />
      </ScreensOf>
    );
  });
