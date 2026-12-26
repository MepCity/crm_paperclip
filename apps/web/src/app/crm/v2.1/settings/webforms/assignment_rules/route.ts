import { assertAvailableWebformModule, assertWebformSetup } from "@crm/core/webforms";
import { apiRoute } from "@/lib/api/server";
import { getAutomationRules } from "@/lib/automation";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, request }) => {
    const module = new URL(request.url).searchParams.get("module") ?? "Leads";
    await assertWebformSetup(ctx, module);
    await assertAvailableWebformModule(ctx, module);
    const rules = await getAutomationRules().activeAssignments(ctx, module);
    return { rules: rules.map((rule) => ({ ...rule, module })) };
  },
  { permission: { admin: "manageWebforms" } },
);
