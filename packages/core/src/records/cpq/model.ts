import { z } from "zod";
import { criteriaSchema } from "../../automation/model";
import type { FieldDefinition } from "../contract";
import { isScorable } from "../scoring";

/**
 * Rules around the product lines of documents (ADR 0026). Client-safe.
 *
 * A price rule sets the list price or the discount of a line; a product rule says which products
 * go together; a guided flow asks questions that lead to a product. Every rule belongs to the product lines of one module, and what a rule did is
 * written on the line it did it to.
 */
export const CPQ_MODULES = ["Quotes", "Sales_Orders", "Purchase_Orders", "Invoices"] as const;
export type CpqModule = (typeof CPQ_MODULES)[number];
export const isCpqModule = (module: string): module is CpqModule =>
  (CPQ_MODULES as readonly string[]).includes(module);
/** The product lines of each document. */
export const LINES_FIELD: Readonly<Record<CpqModule, string>> = {
  Quotes: "Quoted_Items",
  Sales_Orders: "Ordered_Items",
  Purchase_Orders: "Purchase_Items",
  Invoices: "Invoiced_Items",
};

export const CPQ_LIMITS = {
  name: 100,
  description: 1000,
  /** Rules of one kind in an organization. */
  rules: 500,
  /** Products one price rule names, as in the reference. */
  products: 5,
  ranges: 50,
  /** Products one product rule requires, suggests or excludes. */
  companions: 50,
  /** Of a guided flow, as in the reference. */
  questions: 10,
  inputs: 18,
  title: 100,
  question: 250,
} as const;

const id = z.string().min(1).max(64);
const target = {
  name: z.string().trim().min(1).max(CPQ_LIMITS.name),
  description: z.string().trim().max(CPQ_LIMITS.description),
  active: z.boolean(),
  module: z.enum(CPQ_MODULES),
  layoutId: z.string().min(1).max(200),
};

export const PRICE_RULE_TYPES = ["direct", "volume"] as const;
export type PriceRuleType = (typeof PRICE_RULE_TYPES)[number];
export const PRICE_FIELDS = ["List_Price", "Discount"] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
export const isPriceField = (value: unknown): value is PriceField =>
  (PRICE_FIELDS as readonly unknown[]).includes(value);
/** `rate`: percent of the unit price. `absolute`: an amount for one unit. */
export const PRICE_BASES = ["rate", "absolute"] as const;
export type PriceBase = (typeof PRICE_BASES)[number];
/** `flat`: one range prices the whole quantity. `slab`: every range prices its own units. */
export const PRICE_METHODS = ["flat", "slab"] as const;
export type PriceMethod = (typeof PRICE_METHODS)[number];

/** How many units stand in a line; both ends belong to the range. */
export interface QuantityRange {
  from: number;
  to: number;
  value: number;
}
export type RulePrice =
  | { kind: "direct"; base: PriceBase; value: number }
  | { kind: "volume"; base: PriceBase; method: PriceMethod; ranges: readonly QuantityRange[] };

const amount = z.number().finite();
const priceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("direct"), base: z.enum(PRICE_BASES), value: amount }),
  z.strictObject({
    kind: z.literal("volume"),
    base: z.enum(PRICE_BASES),
    method: z.enum(PRICE_METHODS),
    ranges: z
      .array(z.strictObject({ from: amount, to: amount, value: amount }))
      .min(1)
      .max(CPQ_LIMITS.ranges),
  }),
]);

export const priceRuleSchema = z.strictObject({
  ...target,
  type: z.enum(PRICE_RULE_TYPES),
  field: z.enum(PRICE_FIELDS),
  /** Of the document; null fits every one. */
  criteria: criteriaSchema.nullable(),
  products: z
    .array(
      z.strictObject({
        /** Null stands for any product. */
        productId: id.nullable(),
        /** Of the line and its product; null fits every line. */
        criteria: criteriaSchema.nullable(),
        price: priceSchema,
      }),
    )
    .min(1)
    .max(CPQ_LIMITS.products),
});
export type PriceRuleInput = z.infer<typeof priceRuleSchema>;

/** When a product rule works: as a document is made, as it is changed, or both. */
export const PRODUCT_EVENTS = ["both", "create", "edit"] as const;
export type ProductEvent = (typeof PRODUCT_EVENTS)[number];
/** How the units of a companion follow from those of its product. */
export const ROUNDINGS = ["exact", "ceil", "floor"] as const;
export type QuantityRounding = (typeof ROUNDINGS)[number];
/** What happens when somebody already added a required product. */
export const DUPLICATE_ACTIONS = ["overwrite", "skip"] as const;
export type DuplicateAction = (typeof DUPLICATE_ACTIONS)[number];

const quantitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("absolute"), value: amount }),
  z.strictObject({
    kind: z.literal("formula"),
    rounding: z.enum(ROUNDINGS),
    multiplier: amount,
  }),
]);
export type ProductQuantity = z.infer<typeof quantitySchema>;
const lineText = z.string().trim().max(CPQ_LIMITS.description);
const companion = {
  productId: id,
  quantity: quantitySchema,
  /** Null takes the description of the product. */
  description: lineText.nullable(),
  free: z.boolean(),
};

export const productRuleSchema = z.strictObject({
  ...target,
  on: z.enum(PRODUCT_EVENTS),
  criteria: criteriaSchema.nullable(),
  products: z
    .array(z.strictObject({ productId: id.nullable(), criteria: criteriaSchema.nullable() }))
    .min(1)
    .max(CPQ_LIMITS.products),
  required: z
    .array(z.strictObject({ ...companion, duplicates: z.enum(DUPLICATE_ACTIONS).nullable() }))
    .max(CPQ_LIMITS.companions),
  suggested: z.array(z.strictObject(companion)).max(CPQ_LIMITS.companions),
  excluded: z.array(id).max(CPQ_LIMITS.companions),
  /** Values the rule writes into the line of its own product. */
  update: z
    .strictObject({ Quantity: amount.nullable(), Description: lineText.nullable() })
    .nullable(),
  /** Units of its own product in one document. */
  limits: z.strictObject({ min: amount.nullable(), max: amount.nullable() }).nullable(),
});
export type ProductRuleInput = z.infer<typeof productRuleSchema>;
export type RequiredProduct = ProductRuleInput["required"][number];

/** Whose fields a question may ask about: the product itself and the vendor it names. */
export const GUIDED_MODULES = ["Products", "Vendors"] as const;
export type GuidedModule = (typeof GUIDED_MODULES)[number];
export const guidedQuestionsSchema = z
  .array(
    z.strictObject({
      title: z.string().trim().min(1).max(CPQ_LIMITS.title),
      text: z.string().trim().min(1).max(CPQ_LIMITS.question),
      inputs: z
        .array(
          z.strictObject({ module: z.enum(GUIDED_MODULES), field: z.string().min(1).max(200) }),
        )
        .min(1)
        .max(CPQ_LIMITS.inputs),
    }),
  )
  .min(1)
  .max(CPQ_LIMITS.questions);
export type GuidedQuestion = z.infer<typeof guidedQuestionsSchema>[number];
export const guidedFlowSchema = z.strictObject({ ...target, questions: guidedQuestionsSchema });
export type GuidedFlowInput = z.infer<typeof guidedFlowSchema>;

/** How a question is answered; a field that cannot be asked about has none. */
export function guidedInputKind(
  field: FieldDefinition,
): "options" | "range" | "flag" | "text" | null {
  if (!isScorable(field)) return null;
  switch (field.dataType) {
    case "picklist":
    case "multiselectpicklist":
      return "options";
    case "integer":
    case "bigint":
    case "double":
    case "currency":
      return "range";
    case "boolean":
      return "flag";
    case "text":
    case "textarea":
    case "email":
    case "phone":
    case "website":
    case "autonumber":
      return "text";
    default:
      return null;
  }
}
/** Only what is sold can be found, and nobody knows a record by its id. */
export const guidedFields = (
  module: GuidedModule,
  fields: readonly FieldDefinition[],
): FieldDefinition[] =>
  fields.filter(
    (field) =>
      guidedInputKind(field) !== null &&
      field.apiName !== "id" &&
      !(module === "Products" && field.apiName === "Product_Active"),
  );

const amountOrNone = amount.nullable().optional();
export const guidedAnswersSchema = z
  .array(
    z.strictObject({
      /** Places of the question and of its input. */
      question: z.number().int().min(0),
      input: z.number().int().min(0),
      options: z.array(z.string().max(500)).max(500).optional(),
      from: amountOrNone,
      to: amountOrNone,
      flag: z.boolean().nullable().optional(),
      text: z.string().max(500).optional(),
    }),
  )
  .max(CPQ_LIMITS.inputs);
export type GuidedAnswer = z.infer<typeof guidedAnswersSchema>[number];

/** Products a guided flow shows at once. */
export const PRODUCTS_SHOWN = 100;
export interface GuidedProduct {
  id: string;
  name: string;
  code: string | null;
  unitPrice: number | null;
  description: string | null;
  taxes: readonly string[];
}

/** What every rule of the store has besides what was entered. */
export interface Stored {
  id: string;
  /** Rules are tried from the lowest place up. */
  position: number;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}
export type PriceRule = PriceRuleInput & Stored & { kind: "price" };
export type ProductRule = ProductRuleInput & Stored & { kind: "product" };
export type GuidedFlow = GuidedFlowInput & Stored & { kind: "guided" };
export type CpqRule = PriceRule | ProductRule | GuidedFlow;
export type CpqKind = CpqRule["kind"];

/** A price rule as a line remembers it; the line keeps its price when the rule changes. */
export interface LinePriceRule {
  id: string;
  name: string;
  field: PriceField;
  /** Somebody typed another value over that of the rule. */
  typed?: true;
}

/** What a line remembers of the product rule that brought it. */
export interface LineProductRule {
  id: string;
  name: string;
  kind: "required" | "suggested";
  /** The product it came with; a required line leaves together with it. */
  for: string;
  free?: true;
}

/** What product rules change in the lines when a document is saved. */
export interface LineChange {
  kind: "added" | "updated" | "removed";
  rule: string;
  product: string;
  quantity: number;
  /** Only when the quantity is another one. */
  quantityBefore?: number;
  /** Only when the description is another one. */
  description?: string;
}
export interface LineSuggestion {
  rule: { id: string; name: string };
  /** The name of the product it goes with. */
  base: string;
  product: { id: string; name: string };
  quantity: number;
  description: string | null;
  unitPrice: number;
  taxes: readonly { name: string }[];
  free: boolean;
}

/** Fields of the product stand in line criteria under this prefix. */
export const PRODUCT_PREFIX = "Product:";
const NO_VIEWS = { view: false, create: false, edit: false, quickCreate: false };
const lineField = (
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
): FieldDefinition => ({
  apiName,
  label,
  dataType,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: NO_VIEWS,
});
/** The columns of a line that a rule may ask about. */
export const LINE_CRITERIA_FIELDS: readonly FieldDefinition[] = [
  lineField("Quantity", "Quantity", "double"),
  lineField("List_Price", "List Price", "currency"),
  lineField("Discount", "Discount", "currency"),
  lineField("Description", "Description", "textarea"),
];

/** Amounts that follow from the lines would make a rule depend on its own result. */
const TOTALS: ReadonlySet<string> = new Set(["Sub_Total", "Discount", "Tax", "Grand_Total"]);
export const documentCriteriaFields = (fields: readonly FieldDefinition[]): FieldDefinition[] =>
  fields.filter((field) => isScorable(field) && !TOTALS.has(field.apiName));
export const lineCriteriaFields = (products: readonly FieldDefinition[]): FieldDefinition[] => [
  ...LINE_CRITERIA_FIELDS,
  ...products
    .filter(isScorable)
    .map((field) => ({ ...field, apiName: `${PRODUCT_PREFIX}${field.apiName}` })),
];
