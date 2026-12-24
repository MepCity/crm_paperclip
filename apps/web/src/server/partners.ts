import { listMemberIds } from "@crm/core";
import {
  createPartnerPortal,
  createPartnerPrograms,
  createPartnerRegistrations,
  type PartnerPortal,
  type PartnerPrograms,
  type PartnerRegistrations,
} from "@crm/core/partners";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { getCustomizationCoordinator } from "@/lib/customization";
import { getRecordService, recordWriteObserver } from "@/lib/records";
import { appUrl, getPartnerPortalAdmin, getPortalMailer } from "./portals";

let programs: PartnerPrograms | undefined;
export const partnerPrograms = (): PartnerPrograms => (programs ??= createPartnerPrograms());

let portal: PartnerPortal | undefined;
export const partnerPortal = (): PartnerPortal =>
  (portal ??= createPartnerPortal(getPartnerPortalAdmin()));

let registrations: PartnerRegistrations | undefined;
export const partnerRegistrations = (): PartnerRegistrations =>
  (registrations ??= createPartnerRegistrations({
    reader: (ctx) => getRecordService(ctx),
    // A reviewer decides without rights of their own on accounts and deals.
    writer: (ctx) =>
      createFixtureRecordService(ctx, {
        system: true,
        schema: getCustomizationCoordinator(),
        listMemberIds: () => listMemberIds(ctx.orgId),
        writeObserver: recordWriteObserver(ctx),
      }),
    mailer: getPortalMailer(),
    appUrl: appUrl(),
  }));
