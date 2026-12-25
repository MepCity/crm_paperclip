import { notFound } from "next/navigation";
import { LeadConvertScreen } from "../leads/lead-convert-screen";
import { type RouteProps, renderModuleRoute } from "../module-route";

export async function moduleConvertPage(props: RouteProps) {
  const { moduleTab, recordId } = await props.params;
  if (moduleTab !== "Leads" || recordId === "create") notFound();
  return renderModuleRoute(props, "convert", ({ route }) => (
    <LeadConvertScreen orgSlug={route.orgSlug} recordId={route.recordId as string} />
  ));
}
