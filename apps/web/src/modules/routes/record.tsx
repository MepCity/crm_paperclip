import { notFound } from "next/navigation";
import { type RouteProps, renderModuleRoute } from "../module-route";
import { prefetchModuleRecord } from "./record-prefetch";

export async function moduleDetailPage(props: RouteProps) {
  if ((await props.params).recordId === "create") notFound();
  return renderModuleRoute(props, "detail", undefined, prefetchModuleRecord);
}
