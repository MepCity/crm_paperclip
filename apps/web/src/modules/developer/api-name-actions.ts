"use server";

import { requireFunctionAdmin } from "@crm/core/functions";
import { declareActionExempt } from "@/lib/access/action-guard";
import { getCustomizationService } from "@/lib/customization";
import { answered } from "@/modules/functions/result";
import { customizedNames } from "@/server/audit-log/customization";
import { noteSettings } from "@/server/audit-log/record";

export async function renameApiField(
  orgSlug: string,
  module: string,
  expectedRevision: string,
  fieldId: string,
  apiName: string,
) {
  declareActionExempt("memberOnly", "administrators only; checked by requireFunctionAdmin");
  return answered(orgSlug, async (ctx) => {
    await requireFunctionAdmin(ctx);
    const service = await getCustomizationService(ctx).prepare();
    const result = await service.execute(
      module,
      {
        expectedRevision,
        command: { type: "field.rename", fieldId, apiName },
      },
      ["field.rename"],
    );
    if (result.revision !== expectedRevision) {
      const names = await customizedNames(ctx.orgId, module).catch(() => undefined);
      await noteSettings(ctx, {
        area: "modules_fields",
        action: "updated",
        module,
        targetId: fieldId,
        targetName: names?.get(fieldId) ?? apiName,
      });
    }
    return result;
  });
}
