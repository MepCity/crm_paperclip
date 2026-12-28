import { randomUUID } from "node:crypto";
import { errorText, type FieldErrorInput, numberTooLarge, ValidationError } from "../../errors";
import { numberExceedsLimits } from "../../format";
import type { FieldValue, JsonObject } from "../contract";
import { applyPriceRules } from "../cpq/apply";
import { isPriceField } from "../cpq/model";
import { applyProductRules, type Configured, type ProductDefaults } from "../cpq/products";
import {
  AMOUNT_DECIMALS,
  computeLineItemTotals,
  type LineItemInput,
  productTaxNames,
} from "../line-items";
import { type PriceBookTerms, priceBookUnitPrice } from "../price-books";
import { findTax, headerTaxRates, organisationTaxes, type TaxDefinition } from "../tax";
import type { FixtureHookContext, FixtureModuleHooks } from "./hooks";

/** Formula fields owned by the service; client-sent values are ignored (ADR 0016 §3). */
export const lineItemIgnoredFields: ReadonlySet<string> = new Set([
  "Sub_Total",
  "Tax",
  "Grand_Total",
  "Header_Tax_Rates",
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type Stored = Record<string, unknown>;
type Reference = NonNullable<LineItemInput["Product_Name"]>;

/** The records a row may name, and what they are called. */
interface Known {
  has: (id: string) => boolean;
  name: (id: string) => string | undefined;
}

/** Validates one reference of a row; `known` also accepts what the document already named. */
function toReference(ref: unknown, module: string, key: string, known: Known): Reference | null {
  if (ref === null || ref === undefined) return null;
  // A row's lookup has one target module, so the caller need not name it.
  if (!isObject(ref) || (ref.module ?? module) !== module || typeof ref.id !== "string")
    throw new ValidationError({
      [key]: [errorText("invalidReference", "Invalid record reference.")],
    });
  if (!known.has(ref.id))
    throw new ValidationError({
      [key]: [
        errorText(
          "referenceNotInOrganization",
          "Referenced record does not exist in this organization.",
        ),
      ],
    });
  // The row shows the record's own name; a caller that sends only the id gets it too.
  const name = known.name(ref.id) ?? (typeof ref.name === "string" ? ref.name : undefined);
  return { module, id: ref.id, ...(name !== undefined ? { name } : {}) };
}

function toItem(
  raw: unknown,
  index: number,
  itemsField: string,
  known: Readonly<Record<"Products" | "Price_Books", Known>>,
  previous?: Stored,
): LineItemInput {
  const key = (field: string) => `${itemsField}[${index}].${field}`;
  if (!isObject(raw))
    throw new ValidationError({
      [itemsField]: [errorText("invalidLineItem", "Invalid line item.")],
    });
  const product = toReference(raw.Product_Name, "Products", key("Product_Name"), known.Products);
  const priceBook = toReference(
    raw.Price_Book_Name,
    "Price_Books",
    key("Price_Book_Name"),
    known.Price_Books,
  );
  const num = (field: string): number | null | undefined => {
    const value = raw[field];
    if (value === undefined || value === null) return value as null | undefined;
    if (typeof value !== "number")
      throw new ValidationError({ [key(field)]: [errorText("enterNumber", "Enter a number.")] });
    if (previous?.[field] !== value && numberExceedsLimits(value))
      throw new ValidationError({ [key(field)]: [numberTooLarge()] });
    return value;
  };
  const taxes = raw.Line_Tax;
  if (taxes != null && !Array.isArray(taxes))
    throw new ValidationError({
      [key("Line_Tax")]: [errorText("listedTax", "Choose a listed tax.")],
    });
  return {
    ...(typeof raw.id === "string" ? { id: raw.id } : {}),
    Product_Name: product,
    Description: typeof raw.Description === "string" ? raw.Description : null,
    Quantity: (num("Quantity") ?? Number.NaN) as number,
    List_Price: (num("List_Price") ?? Number.NaN) as number,
    Discount: num("Discount"),
    Discount_Percentage: num("Discount_Percentage"),
    Line_Tax: (taxes ?? []).map((tax: unknown) => {
      if (!isObject(tax) || typeof tax.name !== "string")
        throw new ValidationError({
          [key("Line_Tax")]: [errorText("listedTax", "Choose a listed tax.")],
        });
      return { name: tax.name };
    }),
    Price_Book_Name: priceBook,
    ...ruleHint(raw.Price_Rule),
    ...suggestionHint(raw.Product_Rule),
  };
}

/** What a caller says of the rule behind a value; only the name of the field matters. */
function ruleHint(value: unknown): Pick<LineItemInput, "Price_Rule"> {
  if (!isObject(value) || !isPriceField(value.field) || value.typed === true) return {};
  return { Price_Rule: { id: "", name: "", field: value.field } };
}

/** Which suggestion a caller says it took; the rule itself says what that means. */
function suggestionHint(value: unknown): Pick<LineItemInput, "Product_Rule"> {
  if (!isObject(value) || typeof value.id !== "string") return {};
  return { Product_Rule: { id: value.id, name: "", kind: "suggested", for: "" } };
}

/** A line cannot stand beside another one, or has too few or too many units. */
function assertConfiguration({ problems, from }: Configured, itemsField: string): void {
  if (!problems.length) return;
  const errors: FieldErrorInput = {};
  for (const { index, kind, rule, product, other = "", limit = 0 } of problems) {
    const field = kind === "excluded" ? "Product_Name" : "Quantity";
    const params = { rule, product, other, limit: String(limit) };
    const sent = from[index];
    errors[sent == null ? itemsField : `${itemsField}[${sent}].${field}`] ??= [
      kind === "excluded"
        ? errorText(
            "cpqExcluded",
            `${product} and ${other} cannot be in one document (${rule}).`,
            params,
          )
        : kind === "tooFew"
          ? errorText("cpqTooFew", `${product}: at least ${limit} units (${rule}).`, params)
          : errorText("cpqTooMany", `${product}: at most ${limit} units (${rule}).`, params),
    ];
  }
  throw new ValidationError(errors);
}

type StoredLine = Stored;

const referenceId = (row: StoredLine, field: string): string | null => {
  const ref = row[field];
  return isObject(ref) && typeof ref.id === "string" ? ref.id : null;
};
const productId = (row: StoredLine) => referenceId(row, "Product_Name");

const taxNames = (row: StoredLine): string[] =>
  Array.isArray(row.Line_Tax)
    ? row.Line_Tax.flatMap((tax) => (isObject(tax) && typeof tax.name === "string" ? tax.name : []))
    : [];

/** The rate a stored row was calculated with. */
const storedRate = (rows: readonly StoredLine[], name: string): number | undefined => {
  for (const row of rows)
    for (const tax of Array.isArray(row.Line_Tax) ? row.Line_Tax : [])
      if (isObject(tax) && tax.name === name && typeof tax.percentage === "number")
        return tax.percentage;
  return undefined;
};

/**
 * A line with a price book gets its unit price from the book, never from the client. A line that
 * was stored with the same product, book and quantity keeps the price it had.
 */
function applyPriceBooks(
  items: readonly LineItemInput[],
  kept: (item: LineItemInput, index: number) => readonly StoredLine[],
  ctx: FixtureHookContext,
  itemsField: string,
): LineItemInput[] {
  const errors: FieldErrorInput = {};
  const priced = items.map((item, index) => {
    const bookId = item.Price_Book_Name?.id;
    const product = item.Product_Name?.id;
    if (!bookId || !product) return bookId ? { ...item, Price_Book_Name: null } : item;
    const booked = kept(item, index).filter(
      (row) => productId(row) === product && referenceId(row, "Price_Book_Name") === bookId,
    );
    const same = booked.find((row) => row.Quantity === item.Quantity);
    if (typeof same?.List_Price === "number") return { ...item, List_Price: same.List_Price };
    const book = ctx.moduleStore("Price_Books").records.get(bookId)?.fields;
    const only = ctx.priceBookProducts?.(bookId) ?? [];
    if (book?.Active !== true) {
      errors[`${itemsField}[${index}].Price_Book_Name`] = [
        errorText("priceBookInactive", "This price book is not active."),
      ];
      return item;
    }
    if (only.length && !only.includes(product)) {
      errors[`${itemsField}[${index}].Price_Book_Name`] = [
        errorText("priceBookProduct", "This price book does not include the product."),
      ];
      return item;
    }
    // The price of the book would tell the hidden one. A line that had it already told it.
    if (!booked.length && ctx.unitPriceHidden?.()) {
      errors[`${itemsField}[${index}].Price_Book_Name`] = [
        errorText(
          "priceBookHidden",
          "You cannot use a price book because you may not see the prices of products.",
        ),
      ];
      return item;
    }
    const listPrice = ctx.moduleStore("Products").records.get(product)?.fields.Unit_Price;
    return {
      ...item,
      List_Price: priceBookUnitPrice(
        {
          Pricing_Model: book.Pricing_Model as string | null,
          Pricing_Details: (book.Pricing_Details ??
            []) as unknown as PriceBookTerms["Pricing_Details"],
        },
        typeof listPrice === "number" ? listPrice : 0,
        item.Quantity,
      ),
    };
  });
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return priced;
}

/**
 * A new or changed line may carry only its product's taxes. A stored line stays as it is, or
 * loses taxes, as long as its product is the same: `kept` holds the rows it may repeat.
 */
function assertProductTaxes(
  items: readonly LineItemInput[],
  kept: (item: LineItemInput, index: number) => readonly StoredLine[],
  product: (id: string) => Readonly<Record<string, unknown>> | undefined,
  itemsField: string,
  organisation: readonly TaxDefinition[],
): void {
  const errors: FieldErrorInput = {};
  items.forEach((item, index) => {
    const id = item.Product_Name?.id;
    if (!item.Line_Tax?.length || !id) return;
    const names = item.Line_Tax.map((tax) => tax.name);
    const unchanged = kept(item, index).some(
      (row) => productId(row) === id && names.every((name) => taxNames(row).includes(name)),
    );
    if (unchanged) return;
    const stored = product(id);
    const allowed = stored
      ? productTaxNames(stored as Parameters<typeof productTaxNames>[0], organisation)
      : [];
    const foreign = names.find((name) => !allowed.includes(name));
    if (foreign)
      errors[`${itemsField}[${index}].Line_Tax`] = [
        errorText("foreignLineTax", `${foreign} is not a tax of this product.`, { tax: foreign }),
      ];
  });
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

/** The document a new one names as its source, whose lines its form copies. */
const SOURCES: Readonly<Record<string, { field: string; module: string; items: string }>> = {
  Sales_Orders: { field: "Quote_Name", module: "Quotes", items: "Quoted_Items" },
  Invoices: { field: "Sales_Order", module: "Sales_Orders", items: "Ordered_Items" },
};

/**
 * `applyRules` for every document with product lines: validates the inline rows, resolves taxes,
 * products and price books, and recomputes every formula field from scratch on each write.
 */
export function lineItemRules(
  itemsField: string,
  module: string,
): NonNullable<FixtureModuleHooks["applyRules"]> {
  return (fields, _input, previous, ctx, options) => {
    const raw = fields[itemsField];
    const rows: readonly unknown[] = Array.isArray(raw) ? raw : [];
    const products = ctx.moduleStore("Products").records;
    const previousRows = Array.isArray(previous?.[itemsField])
      ? (previous?.[itemsField] as unknown as readonly JsonObject[])
      : [];
    // A clone, a conversion or a document made from another repeats rows, which arrive without ids.
    const from = SOURCES[module];
    const named = from && referenceId(fields, from.field);
    const source = options?.cloneFrom
      ? ctx.moduleStore(module).records.get(options.cloneFrom)?.fields[itemsField]
      : from && named
        ? ctx.moduleStore(from.module).records.get(named)?.fields[from.items]
        : undefined;
    const copied = (ctx.copiedLines ??
      (Array.isArray(source) ? source : [])) as readonly StoredLine[];
    const stored = previous ? (previousRows as unknown as StoredLine[]) : copied;
    // A deleted product or price book keeps its stored reference (dangling-reference read policy).
    const known = (target: "Products" | "Price_Books", field: string, nameField: string): Known => {
      const { records } = ctx.moduleStore(target);
      const kept = new Map(stored.map((row) => [referenceId(row, field), row[field]]));
      return {
        has: (id) => records.has(id) || kept.has(id),
        name: (id) => {
          const name = records.get(id)?.fields[nameField] ?? (kept.get(id) as Reference)?.name;
          return typeof name === "string" ? name : undefined;
        },
      };
    };
    const references = {
      Products: known("Products", "Product_Name", "Product_Name"),
      Price_Books: known("Price_Books", "Price_Book_Name", "Price_Book_Name"),
    };
    const previousById = new Map(previousRows.map((row) => [row.id, row]));
    const checked = rows.map((row, index) =>
      toItem(
        row,
        index,
        itemsField,
        references,
        isObject(row) ? previousById.get(row.id as string) : undefined,
      ),
    );
    // A conversion keeps the order of its source, so its rows match one to one.
    const kept = (item: LineItemInput, index: number): readonly StoredLine[] => {
      if (ctx.copiedLines) return copied.slice(index, index + 1);
      return previous ? stored.filter((row) => row.id === item.id) : copied;
    };
    const organisation = ctx.taxes?.() ?? organisationTaxes;
    assertProductTaxes(checked, kept, (id) => products.get(id)?.fields, itemsField, organisation);
    // A stored or converted row keeps the rate it was calculated with; every other row, a clone
    // included, takes today's.
    const keepsRates = Boolean(previous ?? ctx.copiedLines);
    const places = ctx.amountDecimals?.() ?? AMOUNT_DECIMALS;
    const context = ctx.cpq?.();
    const defaults: ProductDefaults = (id) => {
      const product = products.get(id)?.fields;
      if (!product || product.Product_Active === false) return null;
      return {
        name: String(product.Product_Name ?? ""),
        unitPrice: typeof product.Unit_Price === "number" ? product.Unit_Price : 0,
        description: typeof product.Description === "string" ? product.Description : null,
        taxes: productTaxNames(product as Parameters<typeof productTaxNames>[0], organisation).map(
          (name) => ({ name }),
        ),
      };
    };
    const base = { module, document: fields, previous, products, places, context };
    const configured = applyProductRules(checked, { ...base, stored, kept, defaults });
    // A preview shows what it can; only a write is refused.
    if (ctx.configured) ctx.configured(configured);
    else assertConfiguration(configured, itemsField);
    // Lines that a rule added or took away move the others, which are looked up by their old place.
    const keptAt = (item: LineItemInput, index: number): readonly StoredLine[] => {
      const from = configured.from[index];
      return from === null || from === undefined ? [] : kept(item, from);
    };
    const priced = applyPriceRules(applyPriceBooks(configured.items, keptAt, ctx, itemsField), {
      ...base,
      kept: keptAt,
      priceHidden: ctx.unitPriceHidden?.() === true,
    });
    const importedRates = options?.importLineTaxRows && new Set(options.importLineTaxRows);
    const items = priced.map((item, index) => {
      if (!item.Line_Tax?.length) return item;
      const own = keptAt(item, index).filter((row) => productId(row) === item.Product_Name?.id);
      const inputIndex = configured.from[index];
      const keepRate = keepsRates && (inputIndex == null || !importedRates?.has(inputIndex));
      return {
        ...item,
        Line_Tax: item.Line_Tax.map(({ name }) => {
          const today = findTax(name, organisation)?.percentage;
          const before = storedRate(own, name);
          const percentage = keepRate ? (before ?? today) : (today ?? before);
          if (percentage === undefined)
            throw new ValidationError({
              [`${itemsField}[${index}].Line_Tax`]: [
                errorText("listedTax", "Choose a listed tax."),
              ],
            });
          return { name, percentage };
        }),
      };
    });
    const headerTaxNames = fields.Header_Tax;
    if (headerTaxNames != null && !Array.isArray(headerTaxNames))
      throw new ValidationError({ Header_Tax: [errorText("listedTax", "Choose a listed tax.")] });
    // A conversion hands over the rates of its source in the fields of the new document.
    const rates = headerTaxRates(previous ?? (ctx.copiedLines ? fields : undefined));
    const headerTaxes = ((headerTaxNames ?? []) as unknown[]).map((name) => {
      const tax =
        typeof name === "string"
          ? (findTax(name, rates) ?? findTax(name, organisation))
          : undefined;
      if (!tax)
        throw new ValidationError({ Header_Tax: [errorText("listedTax", "Choose a listed tax.")] });
      return tax;
    });
    const num = (value: FieldValue): number | null => (typeof value === "number" ? value : null);
    const allowEmpty = options?.allowEmptyLines === true;
    const totals = computeLineItemTotals(
      items,
      {
        Discount: num(fields.Discount ?? null),
        Discount_Percentage: num(fields.Discount_Percentage ?? null),
        Header_Tax: headerTaxes,
        Adjustment: num(fields.Adjustment ?? null),
      },
      itemsField,
      { allowEmpty, decimals: ctx.amountDecimals?.() },
    );
    const used = new Set<string>();
    fields[itemsField] = totals.lines.map((line, index) => {
      const sent = items[index]?.id;
      const id = sent && !used.has(sent) ? sent : randomUUID();
      used.add(id);
      return { id, ...line } as unknown as JsonObject;
    });
    fields.Header_Tax_Rates = headerTaxes.map(({ name, percentage }) => ({ name, percentage }));
    fields.Sub_Total = totals.Sub_Total;
    fields.Discount = totals.Discount;
    fields.Discount_Percentage = totals.Discount_Percentage;
    fields.Tax = totals.Tax;
    fields.Adjustment = totals.Adjustment;
    fields.Grand_Total = totals.Grand_Total;
  };
}
