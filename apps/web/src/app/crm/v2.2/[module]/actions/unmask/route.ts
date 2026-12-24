import { parseInput } from "@crm/core/errors";
import { REVEAL_LIMIT, revealValues } from "@crm/core/masking";
import type { ModuleApiName } from "@crm/core/records";
import { z } from "zod";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";
import { recordName } from "@/server/record-name";

export const dynamic = "force-dynamic";

const requestSchema = z.strictObject({
  ids: z.array(z.string().min(1).max(100)).min(1).max(REVEAL_LIMIT),
  fields: z.array(z.string().min(1).max(100)).min(1).max(50),
});

/** Real values of masked fields for people who may see them; the audit log notes each record. */
export const POST = apiRoute<{ module: string }>(
  async ({ ctx, params, request }) => {
    const module = params.module as ModuleApiName;
    const asked = parseInput(requestSchema, await request.json().catch(() => null));
    return {
      data: await revealValues(ctx, getRecordService(ctx), module, asked, (record) =>
        recordName(module, record),
      ),
    };
  },
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
