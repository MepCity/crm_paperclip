import { listMembers } from "@crm/core";
import { BlueprintRunner, BlueprintSetup } from "@crm/core/blueprints";
import { isFunctionAdmin } from "@crm/core/functions";
import { enabledKiosks } from "@crm/core/kiosks";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getActionLibrary, getAutomationRules } from "./automation";
import { getCustomizationCoordinator } from "./customization";
import { getKioskRunner } from "./kiosks";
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
    savedActions: (ctx, module) => getActionLibrary().choices(ctx, module),
    isAdmin: isFunctionAdmin,
    kiosks: enabledKiosks,
  }));

let runner: BlueprintRunner | undefined;

/** Takes records through their blueprints; the transition owners decide who may do what. */
export const getBlueprintRunner = (): BlueprintRunner =>
  (runner ??= new BlueprintRunner({
    records: (ctx, blueprint) => getRecordService(ctx, blueprint ? { blueprint } : {}),
    system: (ctx) =>
      createFixtureRecordService(ctx, {
        system: true,
        schema: getCustomizationCoordinator(),
        listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
      }),
    kiosks: (ctx, ids, record, since) => getKioskRunner().finished(ctx, ids, record, since),
  }));
