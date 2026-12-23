import { Decimal } from "../decimal";
import { LINE_ITEM_DECIMALS } from "../line-items";
import type { PriceField, QuantityRange, RulePrice } from "./model";

/** What a price rule writes into a line. */
export type PriceOutcome =
  | { List_Price: number }
  | { Discount: number; Discount_Percentage: null }
  | { Discount: number; Discount_Percentage: number };

export interface PricedLine {
  quantity: number;
  /** Price of one unit: that of the product for a list price, that of the line for a discount. */
  unitPrice: number | null;
}

/** A part of a unit belongs to the range that its next whole unit falls in, as in price books. */
const before = (range: QuantityRange) => Math.max(range.from - 1, 0);
const holds = (range: QuantityRange, quantity: number) =>
  quantity > before(range) && quantity <= range.to;

/**
 * The outcome of a rule for a line, exact until its last step. Null when the rule has nothing to
 * say: no range holds the quantity, or a share is asked of a product without a price. The next
 * rule is tried then.
 *
 * A list price is rounded to the decimals of the currency, since it is printed beside the
 * quantity; only the average of slabs keeps more, so that the line total is right to the cent.
 */
export function rulePrice(
  field: PriceField,
  price: RulePrice,
  { quantity, unitPrice }: PricedLine,
  places: number,
): PriceOutcome | null {
  if (!(quantity > 0) || (unitPrice === null && (price.base === "rate" || field === "Discount")))
    return null;
  const base = Decimal.of(unitPrice ?? 0);
  /** What one unit costs, or what is taken off it. */
  const each = (value: number): Decimal => {
    if (price.base === "rate") return base.percent(value);
    const off = Decimal.of(value);
    return field === "Discount" && off.compare(base) > 0 ? base : off;
  };
  const whole = (value: number): PriceOutcome => {
    if (field === "List_Price")
      return {
        List_Price: each(value).round(price.base === "rate" ? places : LINE_ITEM_DECIMALS),
      };
    if (price.base === "rate") return { Discount: 0, Discount_Percentage: value };
    return { Discount: each(value).times(quantity).round(places), Discount_Percentage: null };
  };
  if (price.kind === "direct") return whole(price.value);
  if (price.method === "flat") {
    const range = price.ranges.find((one) => holds(one, quantity));
    return range ? whole(range.value) : null;
  }
  let rest = Decimal.of(quantity);
  let total = Decimal.of(0);
  let priced = false;
  for (const range of price.ranges) {
    const units = Decimal.of(Math.min(quantity, range.to)).minus(before(range));
    if (units.compare(0) <= 0) continue;
    priced = true;
    rest = rest.minus(units);
    total = total.plus(each(range.value).times(units));
  }
  if (!priced) return null;
  if (field === "Discount") return { Discount: total.round(places), Discount_Percentage: null };
  // Units outside every range cost what the product costs; without that price there is no answer.
  if (rest.compare(0) > 0 && unitPrice === null) return null;
  return { List_Price: total.plus(base.times(rest)).dividedBy(quantity, LINE_ITEM_DECIMALS) };
}

export type RangeProblem = "whole" | "order" | "overlap";
/** What is wrong with a table of ranges, by row and end. */
export function rangeProblems(
  ranges: readonly { from: number | null; to: number | null }[],
): Map<string, RangeProblem> {
  const problems = new Map<string, RangeProblem>();
  const whole = (value: number | null): value is number =>
    value !== null && Number.isSafeInteger(value) && value >= 1;
  const rows = ranges.map(({ from, to }, index) => ({ from, to, index }));
  for (const { from, to, index } of rows) {
    if (!whole(from)) problems.set(`${index}.from`, "whole");
    if (!whole(to)) problems.set(`${index}.to`, "whole");
    else if (whole(from) && to < from) problems.set(`${index}.to`, "order");
  }
  if (problems.size) return problems;
  rows.sort((a, b) => Number(a.from) - Number(b.from));
  rows.forEach((row, place) => {
    const previous = rows[place - 1];
    if (previous && Number(row.from) <= Number(previous.to))
      problems.set(`${row.index}.from`, "overlap");
  });
  return problems;
}
