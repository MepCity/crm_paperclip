import { notFound } from "next/navigation";
import { Suspense } from "react";
import { supportsPrint } from "@/components/records/print/print-modules";
import { ScreensOf } from "../module-pages";
import { type RouteProps, renderModuleRoute, requireModulePage } from "../module-route";
import { PrintPage } from "../pages/print";
import { ListWait } from "./list-wait";

async function requirePrint(props: RouteProps) {
  const { definition } = await requireModulePage(await props.params);
  if (!supportsPrint(definition.apiName)) notFound();
}

export async function moduleRecordPrintPage(props: RouteProps) {
  await requirePrint(props);
  return renderModuleRoute(props, "print", ({ route, module }) => (
    <ScreensOf module={module.apiName}>
      <PrintPage orgSlug={route.orgSlug} recordId={route.recordId} />
    </ScreensOf>
  ));
}

export async function moduleListPrintPage(props: RouteProps) {
  await requirePrint(props);
  return renderModuleRoute(props, "print-list", ({ route, module, query }) => (
    <Suspense fallback={<ListWait />}>
      <ScreensOf module={module.apiName}>
        <PrintPage
          orgSlug={route.orgSlug}
          viewId={typeof query.viewId === "string" ? query.viewId : route.viewId}
        />
      </ScreensOf>
    </Suspense>
  ));
}
