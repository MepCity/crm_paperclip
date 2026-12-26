import { apiRoute } from "@/lib/api/server";
import { getWebforms } from "@/lib/webforms";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ request, ctx }) => {
    const url = new URL(request.url);
    const moduleName = url.searchParams.get("module") ?? "Leads";
    const fields = await getWebforms().getEligibleFields(ctx, moduleName);
    return { fields };
  },
  { permission: { admin: "manageWebforms" } },
);
