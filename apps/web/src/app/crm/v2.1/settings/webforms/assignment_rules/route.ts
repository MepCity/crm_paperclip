import { WEBFORM_MODULES, type WebformModule } from "@crm/core/webforms";
import { apiRoute } from "@/lib/api/server";
import { getAutomationRules } from "@/lib/automation";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, request }) => {
    const requested = new URL(request.url).searchParams.get("module") as WebformModule;
    const module = WEBFORM_MODULES.includes(requested) ? requested : "Leads";
    const rules = await getAutomationRules().activeAssignments(ctx, module);
    return { rules: rules.map((rule) => ({ ...rule, module })) };
  },
  { permission: { admin: "manageWebforms" } },
);
