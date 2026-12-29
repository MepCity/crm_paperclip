import { criteriaFromPattern, type RuleCriteria } from "../../automation/pattern";
import type { FieldDefinition, FieldValue, RecordData } from "../contract";
import { Decimal } from "../decimal";
import { type CriteriaRuntime, matches } from "../fixture/query";
import type { LineItemInput } from "../line-items";
import { sameStored } from "../same-value";
import {
  type CpqRule,
  documentCriteriaFields,
  isCpqModule,
  type LinePriceRule,
  lineCriteriaFields,
  PRODUCT_PREFIX,
  type PriceRule,
  type ProductRule,
} from "./model";
import { type PriceOutcome, rulePrice } from "./pricing";

/** What the rules of an organization are worked out with; only for the server. */
export interface CpqContext {
  rules: ReadonlyMap<string, CpqRule>;
  runtime: CriteriaRuntime;
  fields: (module: string) => readonly FieldDefinition[];
}
export type Fields = Readonly<Record<string, FieldValue>>;
export type StoredLine = Readonly<Record<string, unknown>>;

export const inOrder = (a: CpqRule, b: CpqRule): number =>
  a.position - b.position || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);

/** The switched-on rules of a module, in the order they are tried. */
export function activeRules<Kind extends CpqRule["kind"]>(
  rules: ReadonlyMap<string, CpqRule>,
  kind: Kind,
  module: string,
): Extract<CpqRule, { kind: Kind }>[] {
  const found: Extract<CpqRule, { kind: Kind }>[] = [];
  for (const rule of rules.values())
    if (rule.kind === kind && rule.active && rule.module === module)
      found.push(rule as Extract<CpqRule, { kind: Kind }>);
  return found.sort(inOrder);
}

const byName = (fields: readonly FieldDefinition[]) =>
  new Map(fields.map((field) => [field.apiName, field]));

/** A condition on a field that is gone since fits nothing, instead of everything. */
function fits(
  criteria: RuleCriteria | null,
  values: Fields,
  fields: ReadonlyMap<string, FieldDefinition>,
  runtime: CriteriaRuntime,
): boolean {
  if (!criteria) return true;
  if (criteria.rows.some(({ field }) => !fields.has(field))) return false;
  const record: RecordData = { id: "", fields: values };
  return matches(record, criteriaFromPattern(criteria), { ...runtime, stored: true }, fields);
}

/** Answers the conditions of rules for one document and its lines. */
export function conditionsOf(
  module: string,
  document: Fields,
  products: ReadonlyMap<string, RecordData>,
  { runtime, fields }: CpqContext,
  places: number,
) {
  let documentFields: ReadonlyMap<string, FieldDefinition> | undefined;
  let lineFields: ReadonlyMap<string, FieldDefinition> | undefined;
  const known = new Map<string, boolean>();
  const productValues = new Map<string, Record<string, FieldValue>>();
  const ofProduct = (id: string) => {
    let values = productValues.get(id);
    if (!values) {
      values = Object.fromEntries(
        Object.entries(products.get(id)?.fields ?? {}).map(([name, value]) => [
          `${PRODUCT_PREFIX}${name}`,
          value,
        ]),
      );
      productValues.set(id, values);
    }
    return values;
  };
  return {
    document(rule: PriceRule | ProductRule): boolean {
      let answer = known.get(rule.id);
      if (answer === undefined) {
        documentFields ??= byName(documentCriteriaFields(fields(module)));
        answer = fits(rule.criteria, document, documentFields, runtime);
        known.set(rule.id, answer);
      }
      return answer;
    },
    line(criteria: RuleCriteria | null, item: LineItemInput): boolean {
      if (!criteria) return true;
      lineFields ??= byName(lineCriteriaFields(fields("Products")));
      const percent = item.Discount_Percentage;
      const discount =
        percent != null
          ? Decimal.of(item.Quantity).times(item.List_Price).percent(percent).round(places)
          : (item.Discount ?? 0);
      return fits(
        criteria,
        {
          ...(item.Product_Name ? ofProduct(item.Product_Name.id) : {}),
          Quantity: item.Quantity,
          List_Price: item.List_Price,
          Discount: discount || null,
          Description: item.Description || null,
        },
        lineFields,
        runtime,
      );
    },
  };
}
export type Conditions = ReturnType<typeof conditionsOf>;

/** Whether an edit touched something of the document that a rule asks about. */
export function documentChanged(
  rules: readonly (PriceRule | ProductRule)[],
  document: Fields,
  previous: Fields | undefined,
): boolean {
  if (!previous) return false;
  const asked = new Set(rules.flatMap(({ criteria }) => criteria?.rows.map((r) => r.field) ?? []));
  return [...asked].some((name) => !sameStored(document[name], previous[name]));
}

export const lineProduct = (line: StoredLine): string | null => {
  const ref = line.Product_Name as { id?: unknown } | null | undefined;
  return typeof ref?.id === "string" ? ref.id : null;
};
const samePrice = (item: LineItemInput, line: StoredLine) => item.List_Price === line.List_Price;
const sameDiscount = (item: LineItemInput, line: StoredLine) =>
  (item.Discount_Percentage ?? null) === (line.Discount_Percentage ?? null) &&
  (item.Discount_Percentage != null || (item.Discount ?? 0) === (line.Discount ?? 0));
const markOf = (line: StoredLine | undefined) => (line?.Price_Rule ?? null) as LinePriceRule | null;

/** The line as it would be without the rule that set its price or its discount. */
function withoutRule(
  item: LineItemInput,
  field: LinePriceRule["field"],
  unitPrice: number | null,
): LineItemInput {
  return field === "Discount"
    ? { ...item, Discount: 0, Discount_Percentage: null }
    : item.Price_Book_Name
      ? item
      : { ...item, List_Price: unitPrice ?? 0 };
}

/** The first rule that fits the line decides; the others are not asked. */
function firstRule(
  item: LineItemInput,
  rules: readonly PriceRule[],
  conditions: Conditions,
  unitPrice: number | null,
  places: number,
): { rule: PriceRule; outcome: PriceOutcome } | null {
  const product = item.Product_Name?.id;
  for (const rule of rules) {
    const entry = rule.products.find(
      ({ productId }) => productId === null || productId === product,
    );
    if (!entry || !conditions.document(rule) || !conditions.line(entry.criteria, item)) continue;
    const outcome = rulePrice(
      rule.field,
      entry.price,
      {
        quantity: item.Quantity,
        unitPrice: rule.field === "List_Price" ? unitPrice : item.List_Price,
      },
      places,
    );
    if (outcome) return { rule, outcome };
  }
  return null;
}

/**
 * Prices the lines of a document by the price rules (ADR 0026 §3).
 *
 * A line that was stored, or copied from another document, with the same product and quantity
 * keeps its price whatever became of the rule; what somebody typed over it since stays too. Every
 * other line is priced anew and its sent value ignored where a rule sets it. So is every line
 * whose document changed in something the rules ask about, unless its price was typed.
 */
export function applyPriceRules(
  items: readonly LineItemInput[],
  options: {
    module: string;
    document: Fields;
    previous: Fields | undefined;
    /** The stored row of a line, or the rows of the document it was copied from. */
    kept: (item: LineItemInput, index: number) => readonly StoredLine[];
    products: ReadonlyMap<string, RecordData>;
    places: number;
    context: CpqContext | undefined;
    /** The writer may not see what products cost. */
    priceHidden?: boolean;
  },
): LineItemInput[] {
  const { module, document, previous, kept, products, places, context } = options;
  if (!isCpqModule(module)) return [...items];
  const rules = context ? activeRules(context.rules, "price", module) : [];
  const moved = documentChanged(rules, document, previous);
  const conditions =
    rules.length && context ? conditionsOf(module, document, products, context, places) : undefined;
  return items.map((sent, index) => {
    const { Price_Rule: hint, ...line } = sent;
    const product = line.Product_Name?.id;
    if (!product) return line;
    const rows = kept(line, index);
    if (!rules.length && !rows.length && !hint) return line;
    const before = rows.find(
      (row) =>
        lineProduct(row) === product &&
        row.Quantity === line.Quantity &&
        (previous || (samePrice(line, row) && sameDiscount(line, row))),
    );
    const mark = markOf(before);
    if (before) {
      const own = mark?.field === "Discount" ? sameDiscount(line, before) : samePrice(line, before);
      const typed = mark !== null && (mark.typed || !own);
      const priceMoved = mark?.field === "Discount" && !samePrice(line, before);
      if (typed) return { ...line, Price_Rule: { ...mark, typed: true } };
      if (!moved && !priceMoved) return mark ? { ...line, Price_Rule: mark } : line;
    }
    const stored = previous ? rows[0] : undefined;
    const old = markOf(stored);
    const unitPrice = products.get(product)?.fields.Unit_Price;
    const listed = typeof unitPrice === "number" ? unitPrice : null;
    // Without a price rule a companion that comes free costs nothing.
    const usual = line.Product_Rule?.free ? 0 : listed;
    // The browser may say that a value came from a rule: all that does is to take it away.
    let plain: LineItemInput = line;
    if (hint && !hint.typed)
      // Going back to the price of the product would tell it to whoever claims a rule.
      plain = withoutRule(plain, hint.field, options.priceHidden ? line.List_Price : usual);
    else if (
      stored &&
      old &&
      !old.typed &&
      (old.field === "Discount" ? sameDiscount(line, stored) : samePrice(line, stored))
    )
      plain = withoutRule(plain, old.field, usual);
    const found = conditions && firstRule(plain, rules, conditions, listed, places);
    if (!found) return plain;
    const { rule, outcome } = found;
    return {
      ...plain,
      ...outcome,
      // The price is no longer that of the book.
      ...("List_Price" in outcome ? { Price_Book_Name: null } : {}),
      Price_Rule: { id: rule.id, name: rule.name, field: rule.field },
    };
  });
}
