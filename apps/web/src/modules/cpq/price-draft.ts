import type { RuleCriteria } from "@crm/core/automation/pattern";
import type {
  CpqModule,
  PriceBase,
  PriceField,
  PriceMethod,
  PriceRule,
  PriceRuleInput,
  PriceRuleType,
} from "@crm/core/records/cpq";
import { type RangeProblem, rangeProblems } from "@crm/core/records/cpq/pricing";
import type { DecimalValue } from "@/components/ui/decimal-field";
import {
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
} from "@/modules/automation-rules/draft";
import { layoutIdOf } from "./kinds";

export interface RangeDraft {
  key: number;
  from: number | null;
  to: number | null;
  value: DecimalValue;
}
export interface PriceDraft {
  base: PriceBase | "";
  method: PriceMethod | "";
  value: DecimalValue;
  ranges: readonly RangeDraft[];
}
export interface ProductDraft {
  /** Null stands for any product. */
  productId: string | null;
  condition: ConditionDraft | null;
  price: PriceDraft;
}
export interface PriceRuleDraft {
  name: string;
  description: string;
  active: boolean;
  module: CpqModule;
  type: PriceRuleType;
  field: PriceField;
  condition: ConditionDraft | null;
  products: readonly ProductDraft[];
}

let keys = 0;
export const newRange = (from: number | null = null): RangeDraft => ({
  key: ++keys,
  from,
  to: null,
  value: null,
});
export const newProduct = (productId: string | null): ProductDraft => ({
  productId,
  condition: null,
  price: { base: "", method: "", value: null, ranges: [newRange(1)] },
});
export const conditionOf = (criteria: PriceRuleInput["criteria"]) =>
  criteria && conditionDraft(criteria as RuleCriteria);
export const criteriaOf = (condition: ConditionDraft | null) =>
  condition?.rows.length ? conditionCriteria(condition) : null;

export function draftOfPriceRule(rule: PriceRule): PriceRuleDraft {
  const { name, description, active, module, type, field } = rule;
  return {
    name,
    description,
    active,
    module,
    type,
    field,
    condition: conditionOf(rule.criteria),
    products: rule.products.map(({ productId, criteria, price }) => ({
      productId,
      condition: conditionOf(criteria),
      price:
        price.kind === "direct"
          ? { base: price.base, method: "", value: price.value, ranges: [newRange(1)] }
          : {
              base: price.base,
              method: price.method,
              value: null,
              ranges: price.ranges.map((range) => ({ ...range, key: ++keys })),
            },
    })),
  };
}

/** The server checks what is still empty or unreadable here. */
export function inputOfPriceRule({ condition, products, ...rest }: PriceRuleDraft): PriceRuleInput {
  return {
    ...rest,
    layoutId: layoutIdOf(rest.module),
    criteria: criteriaOf(condition),
    products: products.map(({ productId, condition: own, price }) => ({
      productId,
      criteria: criteriaOf(own),
      price:
        rest.type === "direct"
          ? { kind: "direct", base: price.base, value: price.value }
          : {
              kind: "volume",
              base: price.base,
              method: price.method,
              ranges: price.ranges.map(({ from, to, value }) => ({ from, to, value })),
            },
    })),
  } as PriceRuleInput;
}

/** A range that is still being filled in is not wrong yet, only unfinished. */
export function shownRangeProblems(ranges: readonly RangeDraft[]): Map<string, RangeProblem> {
  const filled = ranges.every(({ from, to }) => from !== null && to !== null);
  const problems = rangeProblems(ranges);
  if (filled) return problems;
  return new Map(
    [...problems].filter(([place]) => {
      const [row, end] = place.split(".");
      return ranges[Number(row)]?.[end as "from" | "to"] !== null;
    }),
  );
}

export function isComplete({ name, type, products }: PriceRuleDraft): boolean {
  return (
    Boolean(name.trim()) &&
    products.length > 0 &&
    products.every(({ price }) => {
      if (!price.base) return false;
      if (type === "direct") return typeof price.value === "number";
      return (
        Boolean(price.method) &&
        price.ranges.every(({ value }) => typeof value === "number") &&
        rangeProblems(price.ranges).size === 0
      );
    })
  );
}
