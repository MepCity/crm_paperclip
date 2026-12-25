import { notFound } from "next/navigation";
import { type RouteProps, renderModuleRoute } from "../module-route";
import { RecordPage } from "../record-pages";
import { prefetchModuleRecord } from "./record-prefetch";

export async function moduleDetailPage(props: RouteProps) {
  if ((await props.params).recordId === "create") notFound();
  return renderModuleRoute(
    props,
    "detail",
    ({ route, module }) => (
      <RecordPage
        module={module.apiName}
        orgSlug={route.orgSlug}
        recordId={route.recordId as string}
      />
    ),
    prefetchModuleRecord,
  );
}
