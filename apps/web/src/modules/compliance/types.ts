import type { complianceOverview, recordPrivacy } from "@crm/core/compliance";

export type Overview = Awaited<ReturnType<typeof complianceOverview>>;
export type Privacy = NonNullable<Awaited<ReturnType<typeof recordPrivacy>>>;
