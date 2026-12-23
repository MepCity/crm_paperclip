import { type FormatOptions, formatNumberInput, parseNumberInput } from "@crm/core/format";
import {
  computeLineItemTotals,
  type DocumentTotals,
  type LineItemInput,
  type LineItemTotals,
  MAX_LINE_ITEMS,
} from "@crm/core/records/line-items";
import { findTax, type TaxDefinition } from "@crm/core/records/tax";
import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";

type Translate = (key: MessageKey, values?: MessageValues) => string;
const englishTranslate: Translate = translator("en");

/** One editable row; numbers stay strings while typing so "1." and "" survive. */
export interface LineRow {
  key: string;
  id?: string;
  product: { module: string; id: string; name?: string } | null;
  description: string;
  quantity: string;
  listPrice: string;
  discountMode: "amount" | "percent";
  discountValue: string;
  taxes: string[];
}

export interface HeaderState {
  discountMode: "amount" | "percent";
  discountValue: string;
  taxes: string[];
  adjustment: string;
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
    quantity: "1",
    listPrice: "",
    discountMode: "amount",
    discountValue: "",
    taxes: [],
  };
}

/** Reads a typed number in the organization's notation; empty is `null`, anything else NaN. */
export function parseNumber(text: string, format: FormatOptions): number | null {
  const parsed = parseNumberInput(text, format);
  return parsed.kind === "empty" ? null : parsed.kind === "number" ? parsed.value : Number.NaN;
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

/** Server/record shape → editable rows. */
export function rowsFromValue(value: unknown, format: FormatOptions): LineRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry: Json) => {
    const percent = entry.Discount_Percentage as number | null | undefined;
    const taxes = Array.isArray(entry.Line_Tax)
      ? (entry.Line_Tax as { name: string }[]).map((tax) => tax.name)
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
      taxes,
    } satisfies LineRow;
  });
}

function taxEntries(names: readonly string[]): { name: string; percentage: number }[] {
  return names.flatMap((name) => {
    const tax = findTax(name);
    return tax ? [{ name: tax.name, percentage: tax.percentage }] : [];
  });
}

/** Editable rows → the payload shape sent to the record service (formula values omitted). */
export function rowsToValue(rows: readonly LineRow[], format: FormatOptions): Json[] {
  return rows.map((row) => {
    const entry: Json = {
      Product_Name: row.product,
      Description: row.description === "" ? null : row.description,
      Quantity: parseNumber(row.quantity, format) ?? 0,
      List_Price: parseNumber(row.listPrice, format) ?? 0,
      Line_Tax: taxEntries(row.taxes),
    };
    if (row.id) entry.id = row.id;
    const discount = parseNumber(row.discountValue, format) ?? 0;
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
    adjustment: optionalText(values.Adjustment as number | null | undefined, format),
  };
}

/** Header state → record field writes. */
export function headerToValues(header: HeaderState, format: FormatOptions): Json {
  const discount = parseNumber(header.discountValue, format) ?? 0;
  return {
    Discount: header.discountMode === "amount" ? discount : 0,
    Discount_Percentage: header.discountMode === "percent" ? discount : null,
    Header_Tax: header.taxes,
    Adjustment: parseNumber(header.adjustment, format) ?? 0,
  };
}

export interface LiveTotals {
  ok: boolean;
  totals: DocumentTotals | null;
  /** Row index → computed row, only for rows whose inputs are valid on their own. */
  lines: (LineItemTotals | null)[];
}

function lineInput(row: LineRow, format: FormatOptions): LineItemInput {
  const entry = rowsToValue([row], format)[0] as Json;
  return {
    Product_Name: row.product ?? { module: "Products", id: "-" },
    Description: entry.Description as string | null,
    Quantity: entry.Quantity as number,
    List_Price: entry.List_Price as number,
    Discount: entry.Discount as number,
    Discount_Percentage: entry.Discount_Percentage as number | null,
    Line_Tax: entry.Line_Tax as { name: string; percentage: number }[],
  };
}

/** Live preview: never throws; rows with invalid numbers show blank formula cells. */
export function liveTotals(
  rows: readonly LineRow[],
  header: HeaderState,
  format: FormatOptions,
): LiveTotals {
  const lines = rows.map((row) => {
    try {
      return computeLineItemTotals([lineInput(row, format)]).lines[0] ?? null;
    } catch {
      return null;
    }
  });
  try {
    const headerTaxes: TaxDefinition[] = taxEntries(header.taxes);
    const input = rowsToValue(rows, format) as unknown as LineItemInput[];
    const totals = computeLineItemTotals(
      input.map((entry, index) => ({
        ...entry,
        Product_Name: rows[index]?.product ?? { module: "Products", id: "-" },
      })),
      {
        ...(header.discountMode === "percent"
          ? { Discount_Percentage: parseNumber(header.discountValue, format) ?? 0 }
          : { Discount: parseNumber(header.discountValue, format) ?? 0 }),
        Header_Tax: headerTaxes,
        Adjustment: parseNumber(header.adjustment, format) ?? 0,
      },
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
 * mode, discount and adjustment, and the lines without their ids (the clone gets its own rows).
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
  if (Array.isArray(rows)) out[itemsField] = rows.map(({ id: _id, ...row }: Json) => row);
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
  rows.forEach((row, index) => {
    if (!row.product) errors[`[${index}].Product_Name`] = t("records.form.requiredField");
    for (const [field, text] of [
      ["Quantity", row.quantity],
      ["List_Price", row.listPrice],
    ] as const) {
      if (text.trim() !== "" && Number.isNaN(parseNumber(text, format)))
        errors[`[${index}].${field}`] = t("recordUi.lineItems.enterNumber");
    }
  });
  // Every unreadable entry is named at once, on its own input.
  const unreadable = (text: string) => Number.isNaN(parseNumber(text, format));
  rows.forEach((row, index) => {
    if (unreadable(row.discountValue))
      errors[`[${index}].${row.discountMode === "percent" ? "Discount_Percentage" : "Discount"}`] =
        t("recordUi.lineItems.enterNumber");
  });
  if (unreadable(header.discountValue))
    errors[header.discountMode === "percent" ? "Discount_Percentage" : "Discount"] = t(
      "recordUi.lineItems.enterNumber",
    );
  if (unreadable(header.adjustment)) errors.Adjustment = t("recordUi.lineItems.enterNumber");
  const quantityBad = (row: LineRow) => {
    const quantity = parseNumber(row.quantity, format);
    return quantity === null || Number.isNaN(quantity) || quantity <= 0;
  };
  rows.forEach((row, index) => {
    if (!errors[`[${index}].Quantity`] && quantityBad(row))
      errors[`[${index}].Quantity`] = t("recordUi.lineItems.quantityPositive");
  });
  if (Object.keys(errors).length > 0) return errors;
  try {
    const input = rowsToValue(rows, format) as unknown as LineItemInput[];
    computeLineItemTotals(
      input.map((entry, index) => ({
        ...entry,
        Product_Name: rows[index]?.product ?? { module: "Products", id: "-" },
      })),
      {
        ...(header.discountMode === "percent"
          ? { Discount_Percentage: parseNumber(header.discountValue, format) ?? 0 }
          : { Discount: parseNumber(header.discountValue, format) ?? 0 }),
        Header_Tax: taxEntries(header.taxes),
        Adjustment: parseNumber(header.adjustment, format) ?? 0,
      },
    );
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
