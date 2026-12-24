import { can, getAccessSnapshot } from "@crm/core/access";
import { notFound } from "next/navigation";
import { listMenuOf } from "@/components/records/list/list-menu";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { type ModuleRouteParams, requireModulePage } from "@/modules/module-route";
import { ReorderScreen } from "@/modules/reorder/reorder-screen";
import { vendorsToReorderFrom } from "@/modules/reorder/vendors";

export const generateMetadata = titleMetadata("records.chrome.reorderPurchase");

/** Purchase orders for the products whose stock is below their reorder level, vendor by vendor. */
export default async function GeneratePurchaseOrderPage({
  params,
}: {
  params: Promise<ModuleRouteParams>;
}) {
  const route = await params;
  const { definition, context } = await requireModulePage(route);
  if (!listMenuOf(definition.apiName).includes("reorder-purchase")) notFound();
  const access = await getAccessSnapshot(context);
  const allowed =
    can(access, "Products", "view") &&
    can(access, "Vendors", "view") &&
    can(access, "Purchase_Orders", "create");
  if (!allowed) return <AccessDenied />;
  return (
    <>
      <PageTitle title={definition.pageTitle} />
      <ReorderScreen
        orgSlug={route.orgSlug}
        module={definition.apiName}
        vendors={vendorsToReorderFrom(await getRecordService(context).scan("Products"))}
      />
    </>
  );
}
