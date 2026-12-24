import {
  createPartnerPortal,
  createPartnerPrograms,
  type PartnerPortal,
  type PartnerPrograms,
} from "@crm/core/partners";
import { getPartnerPortalAdmin } from "./portals";

let programs: PartnerPrograms | undefined;
export const partnerPrograms = (): PartnerPrograms => (programs ??= createPartnerPrograms());

let portal: PartnerPortal | undefined;
export const partnerPortal = (): PartnerPortal =>
  (portal ??= createPartnerPortal(getPartnerPortalAdmin()));
