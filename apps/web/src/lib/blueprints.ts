import { BlueprintSetup } from "@crm/core/blueprints";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getAutomationRules } from "./automation";
import { getRecordService } from "./records";

let setup: BlueprintSetup | undefined;

/** Setup of blueprints; what it may do is decided by the caller's profile. */
export const getBlueprintSetup = (): BlueprintSetup =>
  (setup ??= new BlueprintSetup({
    assertManager: (ctx) => requireActionPermission(ctx, { admin: "manageAutomation" }),
    records: getRecordService,
    assignmentRules: async (ctx, module) =>
      (await getAutomationRules().listAssignments(ctx))
        .filter((rule) => rule.module === module)
        .map(({ id }) => id),
  }));
