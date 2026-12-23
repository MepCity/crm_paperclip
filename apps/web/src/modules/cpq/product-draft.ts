import type {
  CpqModule,
  DuplicateAction,
  ProductEvent,
  ProductQuantity,
  ProductRule,
  ProductRuleInput,
  QuantityRounding,
} from "@crm/core/records/cpq";
import type { DecimalValue } from "@/components/ui/decimal-field";
import type { ConditionDraft } from "@/modules/automation-rules/draft";
import { layoutIdOf } from "./kinds";
import { conditionOf, criteriaOf } from "./price-draft";

/** `absolute` is a fixed number; the others multiply the quantity of the rule's own product. */
export const QUANTITY_KINDS = ["absolute", "exact", "ceil", "floor"] as const;
export type QuantityKind = "absolute" | QuantityRounding;

export interface CompanionDraft {
  productId: string;
  kind: QuantityKind;
  number: DecimalValue;
  description: string;
  free: boolean;
  /** Only asked for required products. */
  duplicates: DuplicateAction | null;
}
export interface ProductRuleDraft {
  name: string;
  description: string;
  active: boolean;
  module: CpqModule;
  on: ProductEvent;
  condition: ConditionDraft | null;
  products: readonly { productId: string | null; condition: ConditionDraft | null }[];
  required: readonly CompanionDraft[];
  suggested: readonly CompanionDraft[];
  excluded: readonly string[];
  quantity: DecimalValue;
  text: string;
  min: DecimalValue;
  max: DecimalValue;
}
export const NEW_PRODUCT_RULE = {
  on: "both",
  required: [],
  suggested: [],
  excluded: [],
  quantity: null,
  text: "",
  min: null,
  max: null,
} as const;

export const newCompanion = (productId: string): CompanionDraft => ({
  productId,
  kind: "absolute",
  number: 1,
  description: "",
  free: false,
  duplicates: null,
});

type StoredCompanion = ProductRuleInput["suggested"][number] & {
  duplicates?: DuplicateAction | null;
};
const draftOfCompanion = ({ quantity, ...one }: StoredCompanion): CompanionDraft => ({
  productId: one.productId,
  kind: quantity.kind === "absolute" ? "absolute" : quantity.rounding,
  number: quantity.kind === "absolute" ? quantity.value : quantity.multiplier,
  description: one.description ?? "",
  free: one.free,
  duplicates: one.duplicates ?? null,
});

export function draftOfProductRule(rule: ProductRule): ProductRuleDraft {
  const { name, description, active, module, on } = rule;
  return {
    name,
    description,
    active,
    module,
    on,
    condition: conditionOf(rule.criteria),
    products: rule.products.map(({ productId, criteria }) => ({
      productId,
      condition: conditionOf(criteria),
    })),
    required: rule.required.map(draftOfCompanion),
    suggested: rule.suggested.map(draftOfCompanion),
    excluded: rule.excluded,
    quantity: rule.update?.Quantity ?? null,
    text: rule.update?.Description ?? "",
    min: rule.limits?.min ?? null,
    max: rule.limits?.max ?? null,
  };
}

const inputOfCompanion = ({ kind, number, description, ...one }: CompanionDraft) => ({
  productId: one.productId,
  // The server refuses what is empty or unreadable.
  quantity: (kind === "absolute"
    ? { kind, value: number }
    : { kind: "formula", rounding: kind, multiplier: number }) as ProductQuantity,
  description: description.trim() || null,
  free: one.free,
});

export function inputOfProductRule(draft: ProductRuleDraft): ProductRuleInput {
  const { name, description, active, module, on, quantity, min, max } = draft;
  const text = draft.text.trim() || null;
  return {
    name,
    description,
    active,
    module,
    layoutId: layoutIdOf(module),
    on,
    criteria: criteriaOf(draft.condition),
    products: draft.products.map(({ productId, condition }) => ({
      productId,
      criteria: criteriaOf(condition),
    })),
    required: draft.required.map((one) => ({
      ...inputOfCompanion(one),
      duplicates: one.duplicates,
    })),
    suggested: draft.suggested.map(inputOfCompanion),
    excluded: [...draft.excluded],
    update: quantity === null && text === null ? null : { Quantity: quantity, Description: text },
    limits: min === null && max === null ? null : { min, max },
  } as ProductRuleInput;
}

const isNumber = (value: DecimalValue) => typeof value === "number" && value > 0;
const emptyOrNumber = (value: DecimalValue) => value === null || isNumber(value);

export function isProductRuleComplete(draft: ProductRuleDraft): boolean {
  const { name, products, required, suggested, excluded, quantity, text, min, max } = draft;
  return (
    Boolean(name.trim()) &&
    products.length > 0 &&
    [...required, ...suggested].every(({ number }) => isNumber(number)) &&
    [quantity, min, max].every(emptyOrNumber) &&
    (required.length + suggested.length + excluded.length > 0 ||
      Boolean(text.trim()) ||
      quantity !== null ||
      min !== null ||
      max !== null)
  );
}
