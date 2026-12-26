import { getAccessSnapshot } from "@crm/core/access";
import { recordEditable } from "@crm/core/records/record-guard";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/approvals";
import { getApprovals } from "@/lib/approvals";
import { getRecordService } from "@/lib/records";
import { requireRecordEdit } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

/** The record's open approval (who decides, what the lock leaves the viewer), or null. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    const record = await getRecordService(ctx).get(params.module, params.recordId);
    const value = record.fields.Owner;
    const owner =
      typeof value === "string"
        ? value
        : value && typeof value === "object" && "id" in value
          ? String(value.id)
          : null;
    const approval = await getApprovals().recordStatus(ctx, params.module, params.recordId, owner);
    if (
      approval?.canResubmit &&
      !recordEditable(await getAccessSnapshot(ctx), params.module, record)
    )
      return { approval: { ...approval, canResubmit: false } };
    return { approval };
  },
  { permission: { module: "$module", action: "view" } },
);

export const POST = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params, request }) => {
    const { module, recordId } = params;
    const { requestId } = await parseBody(request, z.object({ requestId: z.uuid() }));
    await requireRecordEdit(ctx, module, recordId);
    await getApprovals().resubmit(ctx, module, recordId, requestId);
    return null;
  },
  { permission: { module: "$module", action: "edit" } },
);
