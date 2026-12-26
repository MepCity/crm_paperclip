import { assertAvailableWebformModule } from "@crm/core/webforms";
import { apiRoute } from "@/lib/api/server";
import { getWebforms } from "@/lib/webforms";
import { requireRecordRead } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    await assertAvailableWebformModule(ctx, params.module);
    await requireRecordRead(ctx, params.module, params.recordId);
    const submissions = await getWebforms().getRecordWebformUsage(
      ctx,
      params.module,
      params.recordId,
    );
    return { submissions };
  },
  { permission: { module: "$module", action: "view" } },
);
