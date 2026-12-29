import { type ErrorText, errorText, type FieldErrorInput, ValidationError } from "../errors";
import { QUANTITY_DECIMALS } from "../format";
import type { LinePriceRule, LineProductRule } from "./cpq/model";
import { Decimal, roundAmount } from "./decimal";
import { findTax, organisationTaxes, type TaxDefinition } from "./tax";

/** Limits from ADR 0016 §2. */
export const MIN_LINE_ITEMS = 1;
export const MAX_LINE_ITEMS = 200;
/** Decimals a quantity and a list price keep, as in the reference metadata. */
export const LINE_ITEM_DECIMALS = QUANTITY_DECIMALS;
/** Decimals of an amount unless the home currency says otherwise. */
export const AMOUNT_DECIMALS = 2;

export const LINE_NUMBER_FIELDS = [
  "Quantity",
  "List_Price",
  "Discount",
  "Discount_Percentage",
] as const;

export interface LineItemInput {
  id?: string;
  Product_Name: { module: string; id: string; name?: string } | null;
  Description?: string | null;
  Quantity: number;
  List_Price: number;
  /** Amount mode: the discount as entered. Ignored when Discount_Percentage is set. */
  Discount?: number | null;
  /** Percent mode (our extension): survives quantity changes. */
  Discount_Percentage?: number | null;
  /** The service trusts only `name` and fills in the rate itself before it calculates. */
  Line_Tax?: readonly { name: string; percentage?: number; value?: number }[] | null;
  /** The price book the unit price comes from; empty after the price was typed. */
  Price_Book_Name?: { module: string; id: string; name?: string } | null;
  /** The price rule behind the price or the discount; the service decides, a caller only hints. */
  Price_Rule?: LinePriceRule | null;
  /** The product rule that brought the line; a caller only names the suggestion it took. */
  Product_Rule?: LineProductRule | null;
}

export interface LineTaxValue {
  name: string;
  percentage: number;
  value: number;
}

export interface LineItemTotals {
  Sequence_Number: number;
  Product_Name: LineItemInput["Product_Name"];
  Description: string | null;
  Quantity: number;
  List_Price: number;
  Total: number;
  Discount: number;
  Discount_Percentage: number | null;
  Total_After_Discount: number;
  Tax: number;
  Net_Total: number;
  Line_Tax: LineTaxValue[];
  Price_Book_Name: NonNullable<LineItemInput["Price_Book_Name"]> | null;
  /** Only on lines that a price rule set. */
  Price_Rule?: LinePriceRule;
  /** Only on lines that a product rule brought. */
  Product_Rule?: LineProductRule;
}

export interface HeaderInput {
  /** Amount mode value. Ignored when Discount_Percentage is set. */
  Discount?: number | null;
  Discount_Percentage?: number | null;
  /** Header-level tax selections. */
  Header_Tax?: readonly TaxDefinition[] | null;
  Adjustment?: number | null;
}

export interface DocumentTotals {
  lines: LineItemTotals[];
  Sub_Total: number;
  Discount: number;
  Discount_Percentage: number | null;
  Tax: number;
  Adjustment: number;
  Grand_Total: number;
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function fitsDecimals(value: number): boolean {
  return Number(value.toFixed(LINE_ITEM_DECIMALS)) === value;
}

/**
 * Pure, server-authoritative calculation (ADR 0016 §3). Used by the record service on
 * every write and by forms for live preview. Every step is exact and rounds once, half away from
 * zero, to the decimals of the home currency. Client-sent formula values are never read.
 * Throws ValidationError keyed `<itemsField>[i].<Field>` / header field names.
 */
export function computeLineItemTotals(
  items: readonly LineItemInput[],
  header: HeaderInput = {},
  itemsField = "Quoted_Items",
  options: {
    allowEmpty?: boolean;
    /** Decimals of the home currency, in which every document is kept. */
    decimals?: number | undefined;
  } = {},
): DocumentTotals {
  const places = options.decimals ?? AMOUNT_DECIMALS;
  const round = (value: number) => roundAmount(value, places);
  const errors: FieldErrorInput = {};
  const fail = (key: string, message: ErrorText) => {
    errors[key] = [message];
  };
  const allowEmpty = options.allowEmpty === true;
  if (!allowEmpty && (items.length < MIN_LINE_ITEMS || items.length > MAX_LINE_ITEMS))
    fail(
      itemsField,
      errorText(
        "lineItemCount",
        `Add between ${MIN_LINE_ITEMS} and ${MAX_LINE_ITEMS} line items.`,
        { min: MIN_LINE_ITEMS, max: MAX_LINE_ITEMS },
      ),
    );
  else if (allowEmpty && items.length > MAX_LINE_ITEMS)
    fail(
      itemsField,
      errorText("lineItemCount", `Add between 0 and ${MAX_LINE_ITEMS} line items.`, {
        min: 0,
        max: MAX_LINE_ITEMS,
      }),
    );
  const lines = items.map((item, index): LineItemTotals => {
    const key = (field: string) => `${itemsField}[${index}].${field}`;
    if (!item.Product_Name)
      fail(key("Product_Name"), errorText("requiredField", "This field is required."));
    if (!finite(item.Quantity) || item.Quantity <= 0 || !fitsDecimals(item.Quantity))
      fail(
        key("Quantity"),
        errorText("lineItemQuantity", "Quantity must be greater than 0 with at most 9 decimals."),
      );
    if (!finite(item.List_Price) || item.List_Price < 0)
      fail(key("List_Price"), errorText("lineItemNegativePrice", "List price cannot be negative."));
    else if (!fitsDecimals(item.List_Price))
      fail(
        key("List_Price"),
        errorText("lineItemPriceDecimals", "List price can have at most 9 decimals."),
      );
    const quantity = finite(item.Quantity) ? item.Quantity : 0;
    const listPrice = finite(item.List_Price) ? item.List_Price : 0;
    const product = quantity * listPrice;
    const total =
      Number.isSafeInteger(quantity) &&
      Number.isSafeInteger(listPrice) &&
      Number.isSafeInteger(product)
        ? product
        : Decimal.of(quantity).times(listPrice).round(places);
    const percent = item.Discount_Percentage ?? null;
    let discount: number;
    if (percent !== null) {
      if (!finite(percent) || percent < 0 || percent > 100)
        fail(
          key("Discount_Percentage"),
          errorText("discountPercentRange", "Discount must be between 0 and 100 percent."),
        );
      discount = Decimal.of(total)
        .percent(finite(percent) ? percent : 0)
        .round(places);
    } else {
      const entered = item.Discount ?? 0;
      discount = finite(entered) && entered !== 0 ? round(entered) : 0;
      if (!finite(entered) || entered < 0 || discount > total)
        fail(
          key("Discount"),
          errorText("lineItemDiscountRange", "Discount must be between 0 and the line total."),
        );
    }
    const afterDiscount = discount === 0 ? total : Decimal.of(total).minus(discount).round(places);
    const lineTax: LineTaxValue[] = (item.Line_Tax ?? []).map((tax) => {
      const percentage = tax.percentage;
      if (!finite(percentage) || percentage < 0)
        fail(key("Line_Tax"), errorText("listedTax", "Choose a listed tax."));
      const pct = finite(percentage) ? percentage : 0;
      return {
        name: tax.name,
        percentage: pct,
        value: Decimal.of(afterDiscount).percent(pct).round(places),
      };
    });
    const tax = lineTax.length ? Decimal.sum(lineTax.map(({ value }) => value)).round(places) : 0;
    return {
      Sequence_Number: index + 1,
      Product_Name: item.Product_Name,
      Description: item.Description ?? null,
      Quantity: quantity,
      List_Price: listPrice,
      Total: total,
      Discount: discount,
      Discount_Percentage: percent,
      Total_After_Discount: afterDiscount,
      Tax: tax,
      Net_Total: tax === 0 ? afterDiscount : Decimal.of(afterDiscount).plus(tax).round(places),
      Line_Tax: lineTax,
      Price_Book_Name: item.Price_Book_Name ?? null,
      ...(item.Price_Rule ? { Price_Rule: item.Price_Rule } : {}),
      ...(item.Product_Rule ? { Product_Rule: item.Product_Rule } : {}),
    };
  });
  const subTotal = Decimal.sum(lines.map((line) => line.Net_Total)).round(places);
  const headerPercent = header.Discount_Percentage ?? null;
  let headerDiscount: number;
  if (headerPercent !== null) {
    if (!finite(headerPercent) || headerPercent < 0 || headerPercent > 100)
      fail(
        "Discount_Percentage",
        errorText("discountPercentRange", "Discount must be between 0 and 100 percent."),
      );
    headerDiscount = Decimal.of(subTotal)
      .percent(finite(headerPercent) ? headerPercent : 0)
      .round(places);
  } else {
    const entered = header.Discount ?? 0;
    if (!finite(entered) || entered < 0 || round(entered) > subTotal)
      fail(
        "Discount",
        errorText("documentDiscountRange", "Discount must be between 0 and the sub total."),
      );
    headerDiscount = round(finite(entered) ? entered : 0);
  }
  const taxable = Decimal.of(subTotal).minus(headerDiscount);
  const headerTax = Decimal.sum(
    (header.Header_Tax ?? []).map(({ percentage }) => taxable.percent(percentage).round(places)),
  ).round(places);
  const adjustmentInput = header.Adjustment ?? 0;
  if (!finite(adjustmentInput)) fail("Adjustment", errorText("enterNumber", "Enter a number."));
  const adjustment = round(finite(adjustmentInput) ? adjustmentInput : 0);
  const grandTotal = taxable.plus(headerTax).plus(adjustment).round(places);
  // A document never totals below zero; only the adjustment can take it there.
  if (grandTotal < 0 && !errors.Adjustment)
    fail(
      "Adjustment",
      errorText(
        "grandTotalNegative",
        "The grand total cannot be below zero. Lower the negative adjustment.",
      ),
    );
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return {
    lines,
    Sub_Total: subTotal,
    Discount: headerDiscount,
    Discount_Percentage: headerPercent,
    Tax: headerTax,
    Adjustment: adjustment,
    Grand_Total: grandTotal,
  };
}

/** Product fields the line defaults need (ADR 0016 §6). */
export interface ProductForLine {
  id: string;
  Product_Name: string;
  Unit_Price?: number | null;
  Description?: string | null;
  Taxable?: boolean | null;
  Tax?: readonly string[] | null;
  Product_Active?: boolean | null;
}

/** The taxes a line of this product may carry: the product's own, and only when it is taxable. */
export function productTaxNames(
  product: Pick<ProductForLine, "Taxable" | "Tax">,
  taxes: readonly TaxDefinition[] = organisationTaxes,
): string[] {
  if (product.Taxable !== true) return [];
  return (product.Tax ?? []).filter((name) => findTax(name, taxes) !== undefined);
}

/** Values a product pick writes into a line; keeps an existing discount and non-empty quantity. */
export function productLineDefaults(
  product: ProductForLine,
  current: Partial<LineItemInput> = {},
  organisation: readonly TaxDefinition[] = organisationTaxes,
): LineItemInput {
  const taxes = productTaxNames(product, organisation).flatMap((name) => {
    const definition = findTax(name, organisation);
    return definition ? [{ name: definition.name, percentage: definition.percentage }] : [];
  });
  return {
    ...current,
    Product_Name: { module: "Products", id: product.id, name: product.Product_Name },
    Description: product.Description ?? null,
    List_Price: product.Unit_Price ?? 0,
    Quantity: finite(current.Quantity) && current.Quantity > 0 ? current.Quantity : 1,
    Line_Tax: taxes,
    Price_Book_Name: null,
  };
}
