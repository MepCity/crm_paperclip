import type { AuditArea } from "@crm/core/audit-log/model";
import type { CpqKind } from "@crm/core/records/cpq";
import type { FeatureKey, RoutePermission } from "@/lib/access/route-permission";

const crud = (feature: FeatureKey) => (action: string) => ({ feature, action }) as const;

/** Where the rules of a kind live, and what guards and records them. */
export const CPQ_KINDS: Readonly<
  Record<
    CpqKind,
    {
      path: string;
      permission: (action: "create" | "edit" | "delete") => RoutePermission;
      area: AuditArea;
    }
  >
> = {
  price: { path: "price-rules", permission: crud("priceRules"), area: "price_rules" },
  product: {
    path: "product-configurator",
    permission: crud("productRules"),
    area: "product_rules",
  },
  guided: {
    path: "guided-selling",
    permission: () => ({ admin: "moduleCustomization" }),
    area: "guided_flows",
  },
};
/** Each module has this one layout; its id is part of a rule, for the day there are more. */
export const layoutIdOf = (module: string) => `${module}:layout:default`;
export const cpqPath = (orgSlug: string, kind: CpqKind): string =>
  `/crm/${orgSlug}/settings/${CPQ_KINDS[kind].path}`;
