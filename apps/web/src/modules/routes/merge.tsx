import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ScreensOf } from "../module-pages";
import { type RouteProps, renderModuleRoute } from "../module-route";
import { DeduplicatePage, MergePage } from "../pages/merge";
import { ListWait } from "./list-wait";

export async function moduleMergePage(props: RouteProps) {
  if ((await props.params).recordId === "create") notFound();
  return renderModuleRoute(props, "merge", ({ route, module }) => (
    <ScreensOf module={module.apiName}>
      <MergePage orgSlug={route.orgSlug} recordId={route.recordId as string} />
    </ScreensOf>
  ));
}

export const moduleDeduplicatePage = (props: RouteProps) =>
  renderModuleRoute(props, "deduplicate", ({ route, module }) => (
    <Suspense fallback={<ListWait />}>
      <ScreensOf module={module.apiName}>
        <DeduplicatePage orgSlug={route.orgSlug} />
      </ScreensOf>
    </Suspense>
  ));
