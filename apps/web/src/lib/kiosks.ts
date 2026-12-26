import { listMembers, storedNames } from "@crm/core";
import { uploadedKioskFiles } from "@crm/core/attachments";
import { sendWebhook } from "@crm/core/automation";
import { blueprintKioskUses } from "@crm/core/blueprints";
import { KioskRunner, KioskSetup, loadKioskFunctions } from "@crm/core/kiosks";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getBlueprintRunner } from "./blueprints";
import { getFunctions } from "./functions";
import { getRecordService, getTagService } from "./records";

const assertManager = (ctx: Parameters<typeof requireActionPermission>[0]) =>
  requireActionPermission(ctx, { admin: "moduleCustomization" });

let setup: KioskSetup | undefined;

/** Setup of kiosks; what it may do is decided by the caller's profile. */
export const getKioskSetup = (): KioskSetup =>
  (setup ??= new KioskSetup({
    assertManager,
    records: (ctx) => getRecordService(ctx),
    blueprintUses: blueprintKioskUses,
  }));

let runner: KioskRunner | undefined;

/** Leads people through kiosks, with their own rights. */
export const getKioskRunner = (): KioskRunner =>
  (runner ??= new KioskRunner({
    assertManager,
    records: (ctx) => getRecordService(ctx),
    tags: getTagService,
    people: async (ctx) =>
      new Map(
        (await listMembers(storedNames(ctx))).map(({ userId, name, email }) => [
          userId,
          { name, email },
        ]),
      ),
    webhook: sendWebhook,
    kioskFiles: uploadedKioskFiles,
    functions: {
      get: async (ctx, id) => (await loadKioskFunctions(ctx)).get(id) ?? null,
      list: loadKioskFunctions,
      run: (ctx, call) => getFunctions().runForKiosk(ctx, call),
    },
    askedByBlueprint: (ctx, record, kioskId) =>
      getBlueprintRunner().asksForKiosk(ctx, record, kioskId),
  }));
