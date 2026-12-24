import { createPartnerPrograms, type PartnerPrograms } from "@crm/core/partners";

let programs: PartnerPrograms | undefined;
export const partnerPrograms = (): PartnerPrograms => (programs ??= createPartnerPrograms());
