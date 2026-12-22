import { randomUUID } from "node:crypto";
import { errorText, type FieldErrorInput, ValidationError } from "../../errors";
import type { FieldValue, JsonObject } from "../contract";
import { computeLineItemTotals, type LineItemInput, productTaxNames } from "../line-items";
import { findTax } from "../tax";
import type { FixtureModuleHooks } from "./hooks";

/** Formula fields owned by the service; client-sent values are ignored (ADR 0016 §3). */
export const lineItemIgnoredFields: ReadonlySet<string> = new Set([
  "Sub_Total",
  "Tax",
  "Grand_Total",
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function toItem(
  raw: unknown,
  index: number,
  itemsField: string,
  known: (id: string) => boolean,
  previousProducts: ReadonlyMap<string, string | undefined>,
  productName: (id: string) => string | undefined,
): LineItemInput {
  const key = (field: string) => `${itemsField}[${index}].${field}`;
  if (!isObject(raw)) throw new ValidationError({ [itemsField]: ["Invalid line item."] });
  const ref = raw.Product_Name;
  let product: LineItemInput["Product_Name"] = null;
  if (ref !== null && ref !== undefined) {
    if (!isObject(ref) || ref.module !== "Products" || typeof ref.id !== "string")
      throw new ValidationError({ [key("Product_Name")]: ["Invalid record reference."] });
    // A deleted product keeps its stored reference (dangling-reference read policy).
    if (!known(ref.id) && !previousProducts.has(ref.id))
      throw new ValidationError({
        [key("Product_Name")]: ["Referenced record does not exist in this organization."],
      });
    // The row shows its product's own name; a caller that sends only the id gets it too (N7).
    const name =
      productName(ref.id) ??
      (typeof ref.name === "string" ? ref.name : undefined) ??
      previousProducts.get(ref.id);
    product = { module: "Products", id: ref.id, ...(name !== undefined ? { name } : {}) };
  }
  const num = (field: string): number | null | undefined => {
    const value = raw[field];
    if (value === undefined || value === null) return value as null | undefined;
    if (typeof value !== "number") throw new ValidationError({ [key(field)]: ["Enter a number."] });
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
      if (!isObject(tax) || typeof tax.name !== "string" || !findTax(tax.name))
        throw new ValidationError({
          [key("Line_Tax")]: [errorText("listedTax", "Choose a listed tax.")],
        });
      return { name: tax.name };
    }),
  };
}

type StoredLine = Record<string, unknown>;

const productId = (row: StoredLine): string | null =>
  isObject(row.Product_Name) && typeof row.Product_Name.id === "string"
    ? row.Product_Name.id
    : null;

const taxNames = (row: StoredLine): string[] =>
  Array.isArray(row.Line_Tax)
    ? row.Line_Tax.flatMap((tax) => (isObject(tax) && typeof tax.name === "string" ? tax.name : []))
    : [];

/**
 * A new or changed line may carry only its product's taxes. A stored line stays as it is, or
 * loses taxes, as long as its product is the same: `kept` holds the rows it may repeat.
 */
function assertProductTaxes(
  items: readonly LineItemInput[],
  kept: (item: LineItemInput) => readonly StoredLine[],
  product: (id: string) => Readonly<Record<string, unknown>> | undefined,
  itemsField: string,
): void {
  const errors: FieldErrorInput = {};
  items.forEach((item, index) => {
    const names = (item.Line_Tax ?? []).map((tax) => tax.name);
    const id = item.Product_Name?.id;
    if (names.length === 0 || !id) return;
    const unchanged = kept(item).some(
      (row) => productId(row) === id && names.every((name) => taxNames(row).includes(name)),
    );
    if (unchanged) return;
    const stored = product(id);
    const allowed = stored ? productTaxNames(stored as Parameters<typeof productTaxNames>[0]) : [];
    const foreign = names.find((name) => !allowed.includes(name));
    if (foreign)
      errors[`${itemsField}[${index}].Line_Tax`] = [
        errorText("foreignLineTax", `${foreign} is not a tax of this product.`, { tax: foreign }),
      ];
  });
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

/**
 * `applyRules` for Quotes and Invoices: validates the inline rows, resolves taxes and
 * products, and recomputes every formula field from scratch on each write.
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
    const previousProducts = new Map(
      previousRows.flatMap((row) =>
        isObject(row.Product_Name) && typeof row.Product_Name.id === "string"
          ? [
              [
                row.Product_Name.id,
                typeof row.Product_Name.name === "string" ? row.Product_Name.name : undefined,
              ] as const,
            ]
          : [],
      ),
    );
    const productName = (id: string) => {
      const name = products.get(id)?.fields.Product_Name;
      return typeof name === "string" ? name : undefined;
    };
    const items = rows.map((row, index) =>
      toItem(row, index, itemsField, (id) => products.has(id), previousProducts, productName),
    );
    // A clone or a conversion repeats another record's rows, which arrive without ids.
    const source = options?.cloneFrom
      ? ctx.moduleStore(module).records.get(options.cloneFrom)?.fields[itemsField]
      : undefined;
    const copied = (ctx.copiedLines ??
      (Array.isArray(source) ? source : [])) as readonly StoredLine[];
    assertProductTaxes(
      items,
      (item) =>
        previous
          ? (previousRows as unknown as StoredLine[]).filter((row) => row.id === item.id)
          : copied,
      (id) => products.get(id)?.fields,
      itemsField,
    );
    const headerTaxNames = fields.Header_Tax;
    if (headerTaxNames != null && !Array.isArray(headerTaxNames))
      throw new ValidationError({ Header_Tax: [errorText("listedTax", "Choose a listed tax.")] });
    const headerTaxes = ((headerTaxNames ?? []) as unknown[]).map((name) => {
      const tax = typeof name === "string" ? findTax(name) : undefined;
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
      { allowEmpty },
    );
    const used = new Set<string>();
    fields[itemsField] = totals.lines.map((line, index) => {
      const sent = items[index]?.id;
      const id = sent && !used.has(sent) ? sent : randomUUID();
      used.add(id);
      return { id, ...line } as unknown as JsonObject;
    });
    fields.Sub_Total = totals.Sub_Total;
    fields.Discount = totals.Discount;
    fields.Discount_Percentage = totals.Discount_Percentage;
    fields.Tax = totals.Tax;
    fields.Adjustment = totals.Adjustment;
    fields.Grand_Total = totals.Grand_Total;
  };
}
