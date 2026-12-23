"use client";

import type { LinePriceRule, LineProductRule } from "@crm/core/records/cpq";
import { useUiTranslations } from "@/i18n/client-provider";

/** Under a price or a discount: the rule it comes from, and whether somebody changed it since. */
export function RuleName({ rule }: { rule: LinePriceRule }) {
  const t = useUiTranslations();
  return (
    <p className="line-items__menu-note">
      {t(rule.typed ? "cpq.price.typed" : "cpq.price.by", { name: rule.name })}
    </p>
  );
}

/** The same for a stored line. */
export function LineRuleName({
  item,
  field,
}: {
  item: Readonly<Record<string, unknown>>;
  field: LinePriceRule["field"];
}) {
  const rule = item.Price_Rule as LinePriceRule | undefined;
  return rule?.field === field ? <RuleName rule={rule} /> : null;
}

/** Under a product: the product rule that brought it. */
export function ProductRuleName({ rule }: { rule: LineProductRule }) {
  const t = useUiTranslations();
  return (
    <p className="line-items__menu-note">
      {t(rule.free ? "cpq.product.byFree" : "cpq.product.by", { name: rule.name })}
    </p>
  );
}
