import type { AuditArea } from "@crm/core/audit-log/model";
import type { CpqKind } from "@crm/core/records/cpq";
import type { FeatureKey } from "@/lib/access/route-permission";

/** Where the rules of a kind live, and what guards and records them. */
export const CPQ_KINDS: Readonly<
  Record<CpqKind, { path: string; feature: FeatureKey; area: AuditArea }>
> = {
  price: { path: "price-rules", feature: "priceRules", area: "price_rules" },
};
export const cpqPath = (orgSlug: string, kind: CpqKind): string =>
  `/crm/${orgSlug}/settings/${CPQ_KINDS[kind].path}`;
