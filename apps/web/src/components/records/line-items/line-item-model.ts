import { type FormatOptions, formatNumberInput, parseNumberInput } from "@crm/core/format";
import type { LinesPreview } from "@crm/core/records";
import type { LinePriceRule, LineProductRule, LineSuggestion } from "@crm/core/records/cpq";
import {
  computeLineItemTotals,
  type DocumentTotals,
  type LineItemInput,
  type LineItemTotals,
  MAX_LINE_ITEMS,
} from "@crm/core/records/line-items";
import { findTax, headerTaxRates, type TaxDefinition } from "@crm/core/records/tax";
import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";
import { homeDecimals } from "@/lib/records/record-format";

type Translate = (key: MessageKey, values?: MessageValues) => string;
const englishTranslate: Translate = translator("en");

export type TaxRates = Readonly<Record<string, number>>;
type SavedDiscount = { discount?: number; percent?: number };

/** One editable row; numbers stay strings while typing so "1." and "" survive. */
export interface LineRow {
  key: string;
  id?: string;
  product: { module: string; id: string; name?: string } | null;
  description: string;
  productSearch?: string;
  quantity: string;
  listPrice: string;
  discountMode: "amount" | "percent";
  discountValue: string;
  taxes: string[];
  /** Rates the stored document was calculated with, by tax name; today's rates otherwise. */
  rates?: TaxRates;
  /** The price book the list price comes from; typing a price removes it. */
  priceBook?: { module: string; id: string; name?: string } | null;
  /** The price rule that set the price or the discount, as the service last said. */
  rule?: LinePriceRule | null;
  /** The product rule that brought the row. */
  productRule?: LineProductRule | null;
  /** The product and quantity the row is stored with; such a row keeps what is typed into it. */
  stored?: SavedDiscount & { product: string; quantity: number; listPrice?: number };
}

/** A rule decides over every line until it is stored; after that a person may (ADR 0026 §3). */
export function ruleLocks(row: LineRow, field: LinePriceRule["field"], format: FormatOptions) {
  if (!row.rule || row.rule.typed || row.rule.field !== field) return false;
  const { stored } = row;
  return !(
    stored &&
    stored.product === row.product?.id &&
    stored.quantity === lineNumber(row, "quantity", format)
  );
}

export interface HeaderState {
  discountMode: "amount" | "percent";
  discountValue: string;
  taxes: string[];
  rates?: TaxRates;
  adjustment: string;
  stored?: SavedDiscount & { adjustment?: number };
}

export const EMPTY_HEADER: HeaderState = {
  discountMode: "amount",
  discountValue: "",
  taxes: [],
  adjustment: "",
};

let keyCounter = 0;
export function newRowKey(): string {
  keyCounter += 1;
  return `row-${keyCounter}`;
}

export function emptyRow(): LineRow {
  return {
    key: newRowKey(),
    product: null,
    description: "",
    quantity: "",
    listPrice: "",
    discountMode: "amount",
    discountValue: "",
    taxes: [],
  };
}

export function isEmptyLine(row: LineRow): boolean {
  return (
    !row.id &&
    !row.product &&
    !row.productSearch?.trim() &&
    !row.description.trim() &&
    !row.quantity.trim() &&
    !row.listPrice.trim() &&
    !row.discountValue.trim() &&
    row.taxes.length === 0
  );
}

/** Reads a typed number in the organization's notation; empty is `null`, anything else NaN. */
export function parseNumber(text: string, format: FormatOptions, previous?: number): number | null {
  const parsed = parseNumberInput(text, format, { previous });
  return parsed.kind === "empty" ? null : parsed.kind === "number" ? parsed.value : Number.NaN;
}

export function lineNumber(row: LineRow, field: "quantity" | "listPrice", format: FormatOptions) {
  return parseNumber(row[field], format, row.stored?.[field]);
}

export function lineDiscount(
  {
    discountMode,
    discountValue,
    stored,
  }: Pick<LineRow, "discountMode" | "discountValue" | "stored"> | HeaderState,
  format: FormatOptions,
) {
  return parseNumber(
    discountValue,
    format,
    discountMode === "percent" ? stored?.percent : stored?.discount,
  );
}

/** The input text of a stored number. NaN, an entry that is not a number, stays unreadable text. */
export function numberText(value: number | null | undefined, format: FormatOptions): string {
  return typeof value === "number" && Number.isNaN(value)
    ? "NaN"
    : formatNumberInput(value, format);
}

/** Zero is shown as an empty box in the optional inputs. */
function optionalText(value: number | null | undefined, format: FormatOptions): string {
  return value === 0 ? "" : numberText(value, format);
}

type Json = Record<string, unknown>;
const storedNumber = (value: unknown) => (typeof value === "number" ? value : undefined);
const storedDiscount = (entry: Readonly<Json>): SavedDiscount => ({
  discount: storedNumber(entry.Discount),
  percent: storedNumber(entry.Discount_Percentage),
});

/** Server/record shape → editable rows. */
export function rowsFromValue(
  value: unknown,
  format: FormatOptions,
  previous?: unknown,
): LineRow[] {
  if (!Array.isArray(value)) return [];
  const saved = new Map(
    (Array.isArray(previous) ? previous : []).map((row: Json) => [row.id, row]),
  );
  return value.map((entry: Json) => {
    const percent = entry.Discount_Percentage as number | null | undefined;
    const taxes = Array.isArray(entry.Line_Tax)
      ? (entry.Line_Tax as { name: string; percentage?: number }[])
      : [];
    return {
      key: newRowKey(),
      id: typeof entry.id === "string" ? entry.id : undefined,
      product: (entry.Product_Name as LineRow["product"]) ?? null,
      description: typeof entry.Description === "string" ? entry.Description : "",
      quantity: numberText(entry.Quantity as number | null, format),
      listPrice: numberText(entry.List_Price as number | null, format),
      discountMode: percent !== null && percent !== undefined ? "percent" : "amount",
      discountValue:
        percent !== null && percent !== undefined
          ? numberText(percent, format)
          : optionalText(entry.Discount as number | null, format),
      taxes: taxes.map((tax) => tax.name),
      rates: ratesOf(taxes),
      priceBook: (entry.Price_Book_Name as LineRow["priceBook"]) ?? null,
      rule: (entry.Price_Rule as LineRow["rule"]) ?? null,
      productRule: (entry.Product_Rule as LineRow["productRule"]) ?? null,
      stored: storedLine(saved.get(entry.id)),
    } satisfies LineRow;
  });
}

const storedLine = (entry: Json | undefined): LineRow["stored"] => {
  if (!entry) return undefined;
  const product = (entry.Product_Name as LineRow["product"])?.id;
  return typeof entry.id === "string" && product && typeof entry.Quantity === "number"
    ? {
        ...storedDiscount(entry),
        product,
        quantity: entry.Quantity,
        listPrice: storedNumber(entry.List_Price),
      }
    : undefined;
};

/**
 * The rows with what the service would store: prices and discounts that a rule sets, and what is
 * left of them where no rule does so any more. `sent` are the rows the answer is about; a row that
 * changed since waits for the next one.
 */
export function withRulePrices(
  rows: readonly LineRow[],
  sent: readonly LineRow[],
  { lines, from }: Pick<LinesPreview, "lines" | "from">,
  format: FormatOptions,
): LineRow[] {
  const answers = new Map(
    sent.map((row, index) => [row.key, { row, line: lines[from.indexOf(index)] }]),
  );
  return rows.map((row) => {
    const { row: asked, line } = answers.get(row.key) ?? {};
    if (asked !== row || !line) return row;
    // A product rule will set another quantity on saving; its price is not that of this one.
    if (line.Quantity !== lineNumber(row, "quantity", format)) return row;
    const rule = line.Price_Rule ?? null;
    if (!rule && !row.rule) return row;
    const percent = line.Discount_Percentage;
    return {
      ...row,
      rule,
      listPrice: numberText(line.List_Price, format),
      priceBook: line.Price_Book_Name,
      ...((rule ?? row.rule)?.field === "Discount"
        ? {
            discountMode: percent === null ? ("amount" as const) : ("percent" as const),
            discountValue: optionalText(percent ?? line.Discount, format),
          }
        : {}),
    };
  });
}

/** The rows a form adds for the suggestions somebody chose. */
export const suggestedLines = (chosen: readonly LineSuggestion[]): Json[] =>
  chosen.map(({ rule, product, quantity, description, unitPrice, taxes }) => ({
    Product_Name: { module: "Products", ...product },
    Description: description,
    Quantity: quantity,
    List_Price: unitPrice,
    Line_Tax: taxes,
    // The service looks up what the rule says about the product.
    Product_Rule: { ...rule, kind: "suggested", for: "" },
  }));

const ratesOf = (taxes: readonly { name: string; percentage?: number }[]): TaxRates =>
  Object.fromEntries(
    taxes.flatMap(({ name, percentage }) =>
      typeof percentage === "number" ? [[name, percentage]] : [],
    ),
  );

/** Lines whose totals list the discount before the tax, as observed on orders but not on quotes. */
/** The document each list of lines belongs to. */
export const DOCUMENT_OF: Readonly<Record<string, string>> = {
  Quoted_Items: "Quotes",
  Ordered_Items: "Sales_Orders",
  Purchase_Items: "Purchase_Orders",
  Invoiced_Items: "Invoices",
};
export const DISCOUNT_FIRST_FIELDS: readonly string[] = ["Ordered_Items", "Purchase_Items"];

/** The rate a chosen tax is shown and previewed with; `undefined` until the taxes are loaded. */
export function rateOf(
  name: string,
  rates: TaxRates | undefined,
  taxes: readonly TaxDefinition[],
): number | undefined {
  return rates?.[name] ?? findTax(name, taxes)?.percentage;
}

const taxEntries = (
  { taxes: names, rates }: Pick<LineRow, "taxes" | "rates">,
  taxes: readonly TaxDefinition[],
): TaxDefinition[] => names.map((name) => ({ name, percentage: rateOf(name, rates, taxes) ?? 0 }));

/** Editable rows → the payload shape sent to the record service (formula values omitted). */
export function rowsToValue(
  rows: readonly LineRow[],
  format: FormatOptions,
  taxes: readonly TaxDefinition[],
): Json[] {
  return rows.map((row) => {
    const entry: Json = {
      Product_Name: row.product,
      Description: row.description === "" ? null : row.description,
      Quantity: lineNumber(row, "quantity", format) ?? 0,
      List_Price: lineNumber(row, "listPrice", format) ?? 0,
      // Only a known rate is written, so that a form drawn again later still takes the real one.
      Line_Tax: row.taxes.map((name) => {
        const percentage = rateOf(name, row.rates, taxes);
        return percentage === undefined ? { name } : { name, percentage };
      }),
      Price_Book_Name: row.priceBook ?? null,
    };
    if (row.rule) entry.Price_Rule = row.rule;
    if (row.productRule) entry.Product_Rule = row.productRule;
    if (row.id) entry.id = row.id;
    const discount = lineDiscount(row, format) ?? 0;
    if (row.discountMode === "percent") {
      entry.Discount_Percentage = discount;
      entry.Discount = 0;
    } else {
      entry.Discount_Percentage = null;
      entry.Discount = discount;
    }
    return entry;
  });
}

export function headerFromValues(
  values: Readonly<Record<string, unknown>>,
  format: FormatOptions,
  previous?: Readonly<Json>,
): HeaderState {
  const percent = values.Discount_Percentage as number | null | undefined;
  const discount = values.Discount as number | null | undefined;
  return {
    discountMode: percent !== null && percent !== undefined ? "percent" : "amount",
    discountValue:
      percent !== null && percent !== undefined
        ? numberText(percent, format)
        : optionalText(discount, format),
    taxes: Array.isArray(values.Header_Tax) ? (values.Header_Tax as string[]) : [],
    rates: ratesOf((values.Header_Tax_Rates as TaxDefinition[] | undefined) ?? []),
    adjustment: optionalText(values.Adjustment as number | null | undefined, format),
    stored: previous
      ? { ...storedDiscount(previous), adjustment: storedNumber(previous.Adjustment) }
      : undefined,
  };
}

function headerAmounts(header: HeaderState, format: FormatOptions) {
  const discount = lineDiscount(header, format) ?? 0;
  return {
    Discount: header.discountMode === "amount" ? discount : 0,
    Discount_Percentage: header.discountMode === "percent" ? discount : null,
    Adjustment: parseNumber(header.adjustment, format, header.stored?.adjustment) ?? 0,
  };
}

/** Header state → record field writes. */
export function headerToValues(header: HeaderState, format: FormatOptions): Json {
  return { ...headerAmounts(header, format), Header_Tax: header.taxes };
}

export interface LiveTotals {
  ok: boolean;
  totals: DocumentTotals | null;
  /** Row index → computed row, only for rows whose inputs are valid on their own. */
  lines: (LineItemTotals | null)[];
}

/** A row as the calculation takes it. */
function lineInput(
  row: LineRow,
  format: FormatOptions,
  taxes: readonly TaxDefinition[],
): LineItemInput {
  const entry = rowsToValue([row], format, taxes)[0] as Json;
  return {
    Product_Name: row.product ?? { module: "Products", id: "-" },
    Description: entry.Description as string | null,
    Quantity: entry.Quantity as number,
    List_Price: entry.List_Price as number,
    Discount: entry.Discount as number,
    Discount_Percentage: entry.Discount_Percentage as number | null,
    Line_Tax: taxEntries(row, taxes),
  };
}

const ratesKnown = (
  { taxes: names, rates }: Pick<LineRow, "taxes" | "rates">,
  taxes: readonly TaxDefinition[],
): boolean => names.every((name) => rateOf(name, rates, taxes) !== undefined);

/**
 * Live preview: never throws; rows with invalid numbers show blank formula cells, and so does
 * everything that depends on a tax whose rate is not known (yet).
 */
export function liveTotals(
  rows: readonly LineRow[],
  header: HeaderState,
  format: FormatOptions,
  taxes: readonly TaxDefinition[],
): LiveTotals {
  const decimals = { decimals: homeDecimals(format) };
  const lines = rows.map((row) => {
    if (!ratesKnown(row, taxes)) return null;
    try {
      return (
        computeLineItemTotals([lineInput(row, format, taxes)], {}, "", decimals).lines[0] ?? null
      );
    } catch {
      return null;
    }
  });
  if (![...rows, header].every((entry) => ratesKnown(entry, taxes)))
    return { ok: false, totals: null, lines };
  try {
    const totals = computeLineItemTotals(
      rows.map((row) => lineInput(row, format, taxes)),
      {
        ...headerAmounts(header, format),
        Header_Tax: taxEntries(header, taxes),
      },
      "",
      { ...decimals, allowEmpty: true },
    );
    return { ok: true, totals, lines };
  } catch {
    return { ok: false, totals: null, lines };
  }
}

export { MAX_LINE_ITEMS };

/** Fields the editor owns in the totals block; the generic form must not render them. */
export const LINE_ITEM_HEADER_FIELDS: readonly string[] = [
  "Sub_Total",
  "Discount",
  "Tax",
  "Adjustment",
  "Grand_Total",
];
/** Internal fields (ADR 0016 §2/§3): not in any layout, but written with the record. */
export const LINE_ITEM_EXTRA_FIELDS: readonly string[] = ["Discount_Percentage", "Header_Tax"];

/** What an edit form starts with; the rates are only shown, the service keeps its own. */
export function storedLineItemExtras(
  source: Readonly<Record<string, unknown>> | undefined,
): Record<string, never> {
  return { ...pickLineItemExtras(source), Header_Tax_Rates: headerTaxRates(source) as never };
}

export function pickLineItemExtras(
  source: Readonly<Record<string, unknown>> | undefined,
): Record<string, never> {
  const out: Record<string, unknown> = {};
  for (const name of LINE_ITEM_EXTRA_FIELDS) {
    if (source && name in source && source[name] !== undefined) out[name] = source[name];
  }
  return out as Record<string, never>;
}

/**
 * What a clone takes from its source beyond the cloneable fields: the document-level tax, discount
 * mode, discount and adjustment, and the lines without their ids (the clone gets its own rows)
 * and without their rates (a new document takes today's).
 */
export function cloneLineItems(
  source: Readonly<Record<string, unknown>>,
  itemsField: string,
): Record<string, never> {
  const out: Record<string, unknown> = pickLineItemExtras(source);
  for (const name of ["Discount", "Adjustment"]) {
    if (source[name] !== undefined) out[name] = source[name];
  }
  const rows = source[itemsField];
  if (Array.isArray(rows))
    out[itemsField] = rows.map(({ id: _id, ...row }: Json) => ({
      ...row,
      Line_Tax: Array.isArray(row.Line_Tax)
        ? row.Line_Tax.map((tax: { name: string }) => ({ name: tax.name }))
        : [],
    }));
  return out as Record<string, never>;
}

/** Client-side check mirroring the service: ≥1 row and per-row/header limits. */
export function validateLineItems(
  rows: readonly LineRow[],
  header: HeaderState,
  format: FormatOptions,
  t: Translate = englishTranslate,
): Record<string, string> {
  if (rows.length === 0) return { "": t("recordUi.lineItems.atLeastOne") };
  const errors: Record<string, string> = {};
  const checkNumbers = (
    prefix: string,
    numbers: Readonly<Record<string, number | null | undefined>>,
  ) => {
    for (const [field, value] of Object.entries(numbers))
      if (Number.isNaN(value)) errors[`${prefix}${field}`] = t("recordUi.lineItems.enterNumber");
  };
  const lines = rows.map((row, index) => {
    const line = lineInput(row, format, []);
    const { Quantity, List_Price, Discount, Discount_Percentage } = line;
    if (!row.product) errors[`[${index}].Product_Name`] = t("records.form.requiredField");
    checkNumbers(`[${index}].`, { Quantity, List_Price, Discount, Discount_Percentage });
    if (Quantity <= 0) errors[`[${index}].Quantity`] = t("recordUi.lineItems.quantityPositive");
    return line;
  });
  const amounts = headerAmounts(header, format);
  checkNumbers("", amounts);
  if (Object.keys(errors).length > 0) return errors;
  try {
    // The rows carry the rates they were shown with.
    computeLineItemTotals(lines, { ...amounts, Header_Tax: taxEntries(header, []) }, "", {
      decimals: homeDecimals(format),
    });
  } catch (error) {
    const { fieldErrors, fieldErrorTexts } = error as {
      fieldErrors?: Record<string, string[]>;
      fieldErrorTexts?: Record<string, ({ key: string; values?: MessageValues } | null)[]>;
    };
    if (fieldErrors) {
      for (const [key, messages] of Object.entries(fieldErrors)) {
        // A keyed message is shown in the interface language.
        const keyed = fieldErrorTexts?.[key]?.[0];
        errors[key.replace(/^[A-Za-z_]+(?=\[)/, "") || (key.includes("[") ? "" : key)] = keyed
          ? t(`serverErrors.messages.${keyed.key}` as MessageKey, keyed.values)
          : (messages[0] ?? t("recordUi.lineItems.invalidValue"));
      }
    }
  }
  return errors;
}
