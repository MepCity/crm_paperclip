import { applyToUpcoming, deleteFromHere, seriesInfo } from "@crm/core/activity-automation";
import { z } from "zod";
import { operationDeps, runOperation } from "@/lib/api/operation-route";
import { apiRoute } from "@/lib/api/server";
import { invalid } from "@/lib/api/wire/codec";
import { operations } from "@/lib/api/wire/operations";
import { bodyOf } from "@/lib/api/wire/request-body";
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

const applySchema = z.object({
  fields: z.array(z.string().min(1)).min(1).max(100),
  data: z.array(z.unknown()).length(1).optional(),
  seen: z.unknown().optional(),
});

/**
 * Copies the named fields of this occurrence to the later ones. With `data` this one is saved in
 * the same request, as its own update would save it: all of them change or none does.
 */
export const POST = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const parsed = applySchema.safeParse(await bodyOf({ params, query: {}, request }));
    if (!parsed.success) return invalid("fields");
    const { fields, data, seen } = parsed.data;
    const { module, recordId } = params;
    const records = getRecordService(ctx, { coverWriteConflicts: true });
    const work = async () => {
      if (data)
        await runOperation(operations.update, () => operationDeps(ctx, records), {
          params,
          query: {},
          body: { data, ...(seen === undefined ? {} : { seen }) },
        });
      return applyToUpcoming(activityAutomation, ctx.orgId, records, module, recordId, fields);
    };
    return { updated: await (records.atomically ? records.atomically(work) : work()) };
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
