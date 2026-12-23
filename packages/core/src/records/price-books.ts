import { errorText, type FieldErrorInput, ValidationError } from "../errors";
import { Decimal } from "./decimal";
import { LINE_ITEM_DECIMALS } from "./line-items";

/** The rows of a price book. They are not product lines, although both are lists of rows. */
export const PRICE_RANGES_FIELD = "Pricing_Details";
export const PRICING_MODELS = ["Flat", "Differential"] as const;
export type PricingModel = (typeof PRICING_MODELS)[number];
export const MAX_PRICE_RANGES = 100;

export interface PriceRange {
  id?: string;
  /** First and last quantity of the range; both belong to it. */
  From_Range: number;
  To_Range: number;
  /** Percent taken off the list price. */
  Discount: number;
}

export interface PriceBookTerms {
  Pricing_Model: string | null;
  Pricing_Details: readonly PriceRange[];
}

/** What a line needs to offer the price books of its product (ADR 0022 §4). */
export interface ProductPriceBooks {
  /** `null` when the product has no price or the reader may not see it. */
  listPrice: number | null;
  books: readonly (PriceBookTerms & { id: string; name: string })[];
}

export const isPricingModel = (value: unknown): value is PricingModel =>
  (PRICING_MODELS as readonly unknown[]).includes(value);

/**
 * The ranges in ascending order. They are whole quantities and follow each other without a gap or
 * an overlap: 1–10, 11–50, 51–100. Errors are keyed by the row as it was sent.
 */
export function checkedPriceRanges(input: unknown): PriceRange[] {
  const rows: readonly Partial<PriceRange>[] = Array.isArray(input) ? input : [];
  const errors: FieldErrorInput = {};
  const key = (index: number, field: string) => `${PRICE_RANGES_FIELD}[${index}].${field}`;
  if (!rows.length || rows.length > MAX_PRICE_RANGES)
    throw new ValidationError({
      [PRICE_RANGES_FIELD]: [
        errorText("priceRangeCount", `Add between 1 and ${MAX_PRICE_RANGES} ranges.`, {
          max: `${MAX_PRICE_RANGES}`,
        }),
      ],
    });
  const whole = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  rows.forEach((row, index) => {
    for (const field of ["From_Range", "To_Range"] as const)
      if (!whole(row?.[field]))
        errors[key(index, field)] = [
          errorText("priceRangeWhole", "Enter a whole number, 0 or more."),
        ];
    if (!errors[key(index, "To_Range")] && !errors[key(index, "From_Range")])
      if ((row.To_Range as number) < (row.From_Range as number))
        errors[key(index, "To_Range")] = [
          errorText("priceRangeOrder", "To cannot be smaller than From."),
        ];
    const discount = row?.Discount;
    if (typeof discount !== "number" || !(discount >= 0 && discount <= 100))
      errors[key(index, "Discount")] = [
        errorText("priceRangeDiscount", "Enter a discount between 0 and 100 percent."),
      ];
  });
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const ordered = rows
    .map((row, index) => ({ row: row as PriceRange, index }))
    .sort((a, b) => a.row.From_Range - b.row.From_Range || a.row.To_Range - b.row.To_Range);
  ordered.forEach(({ row, index }, position) => {
    const before = ordered[position - 1]?.row;
    if (!before) return;
    const start = `${before.To_Range + 1}`;
    if (row.From_Range <= before.To_Range)
      errors[key(index, "From_Range")] = [
        errorText("priceRangeOverlap", `This range overlaps another one. Start at ${start}.`, {
          start,
        }),
      ];
    else if (row.From_Range > before.To_Range + 1)
      errors[key(index, "From_Range")] = [
        errorText("priceRangeGap", `There is a gap before this range. Start at ${start}.`, {
          start,
        }),
      ];
  });
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return ordered.map(({ row }) => ({
    ...(typeof row.id === "string" ? { id: row.id } : {}),
    From_Range: row.From_Range,
    To_Range: row.To_Range,
    Discount: row.Discount,
  }));
}

/**
 * Unit price of a quantity. `Flat`: the range that holds the quantity prices all of it.
 * `Differential`: every range prices its own slice, and the unit price is their average.
 * Quantities outside every range pay the list price. A part of a unit belongs to the range that
 * its next whole unit falls in.
 */
export function priceBookUnitPrice(
  terms: PriceBookTerms,
  listPrice: number,
  quantity: number,
): number {
  const ranges = [...terms.Pricing_Details].sort((a, b) => a.From_Range - b.From_Range);
  const list = Decimal.of(listPrice);
  const off = (percent: number) => list.minus(list.percent(percent));
  if (!(quantity > 0) || !isPricingModel(terms.Pricing_Model))
    return list.round(LINE_ITEM_DECIMALS);
  /** A range covers the units after `start` up to and including its last one. */
  const start = (range: PriceRange) => Math.max(range.From_Range - 1, 0);
  if (terms.Pricing_Model === "Flat") {
    const range = ranges.find((row) => quantity > start(row) && quantity <= row.To_Range);
    return (range ? off(range.Discount) : list).round(LINE_ITEM_DECIMALS);
  }
  let rest = Decimal.of(quantity);
  let total = Decimal.of(0);
  for (const range of ranges) {
    const units = Decimal.of(Math.min(quantity, range.To_Range)).minus(start(range));
    if (units.compare(0) <= 0) continue;
    rest = rest.minus(units);
    total = total.plus(off(range.Discount).times(units));
  }
  return total.plus(list.times(rest)).dividedBy(quantity, LINE_ITEM_DECIMALS);
}
