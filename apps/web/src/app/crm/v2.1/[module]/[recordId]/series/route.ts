import { applyToUpcoming, deleteFromHere, seriesInfo } from "@crm/core/activity-automation";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getRecordService } from "@/lib/records";
import { requireRecordRead } from "@/server/access/record-guard";
import { activityAutomation } from "@/server/automation/records";

export const dynamic = "force-dynamic";

type Params = { module: string; recordId: string };

/** The active series of a repeating task or meeting, or null. */
export const GET = apiRoute<Params>(
  async ({ ctx, params }) => {
    await requireRecordRead(ctx, params.module, params.recordId);
    return {
      series: await seriesInfo(activityAutomation, ctx.orgId, params.module, params.recordId),
    };
  },
  { permission: { module: "$module", action: "view" } },
);

const applySchema = z.object({ fields: z.array(z.string().min(1)).min(1).max(100) });

/** Copies the named saved fields of this occurrence to the later ones. */
export const POST = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const { fields } = await parseBody(request, applySchema);
    const updated = await applyToUpcoming(
      activityAutomation,
      ctx.orgId,
      getRecordService(ctx),
      params.module,
      params.recordId,
      fields,
    );
    return { updated };
  },
  { permission: { module: "$module", action: "edit" } },
);

/** Deletes this occurrence and the later ones. */
export const DELETE = apiRoute<Params>(
  async ({ ctx, params }) => ({
    deleted: await deleteFromHere(
      activityAutomation,
      ctx.orgId,
      getRecordService(ctx),
      params.module,
      params.recordId,
    ),
  }),
  { permission: { module: "$module", action: "delete" } },
);
