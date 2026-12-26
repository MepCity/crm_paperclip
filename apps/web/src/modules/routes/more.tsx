import { availableWebformModule } from "@crm/core/webforms";
import { notFound } from "next/navigation";
import { loadWizardDrafts } from "@/server/wizard-drafts";
import { ScreensOf } from "../module-pages";
import { type RouteProps, renderModuleRoute, requireModulePage } from "../module-route";
import { DraftsPage, SubmissionsPage, TagsPage } from "../pages/more";

export const moduleTagsPage = (props: RouteProps) =>
  renderModuleRoute(props, "tags", ({ route, module }) => (
    <ScreensOf module={module.apiName}>
      <TagsPage orgSlug={route.orgSlug} />
    </ScreensOf>
  ));

export const moduleDraftsPage = (props: RouteProps) =>
  renderModuleRoute(props, "drafts", async ({ route, module, context }) => (
    <ScreensOf module={module.apiName}>
      <DraftsPage
        orgSlug={route.orgSlug}
        drafts={await loadWizardDrafts(context, module.apiName)}
      />
    </ScreensOf>
  ));

export async function moduleSubmissionsPage(props: RouteProps) {
  const { definition, context } = await requireModulePage(await props.params);
  if (!(await availableWebformModule(context, definition.apiName))) notFound();
  return renderModuleRoute(props, "submissions", ({ route, module }) => (
    <ScreensOf module={module.apiName}>
      <SubmissionsPage orgSlug={route.orgSlug} />
    </ScreensOf>
  ));
}
