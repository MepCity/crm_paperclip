import { errorText, type FieldErrorInput, ValidationError } from "../errors";
import { foldCase } from "../text";

/** A tax of the organisation (ADR 0022 §5). The name is its key: products and documents store it. */
export interface TaxDefinition {
  name: string;
  percentage: number;
}

/** The rates of an organisation that never changed its list, as in the reference: 0 %. */
export const organisationTaxes: readonly TaxDefinition[] = [
  { name: "Sales Tax", percentage: 0 },
  { name: "Vat", percentage: 0 },
];

/**
 * The fixed list from before taxes became a setting. Only documents stored without a rate of
 * their own are still read with it, so their amounts stay; nothing new is calculated with it.
 */
export const legacyTaxes: readonly TaxDefinition[] = [
  { name: "Sales Tax", percentage: 0 },
  { name: "Vat", percentage: 20 },
];

export const MAX_TAXES = 50;
const MAX_NAME = 100;
const MAX_DECIMALS = 3;

/**
 * Display form used in pickers, popups and files: `Name - P %`. As in the reference a whole rate
 * keeps one decimal (`Vat - 0.0 %`), so a file from there names the same option.
 */
export function taxLabel(tax: TaxDefinition): string {
  const { name, percentage } = tax;
  return `${name} - ${Number.isInteger(percentage) ? percentage.toFixed(1) : percentage} %`;
}

export function findTax(
  name: string,
  taxes: readonly TaxDefinition[] = organisationTaxes,
): TaxDefinition | undefined {
  return taxes.find((tax) => tax.name === name);
}

/** The list as it is stored; errors are keyed by row, e.g. `taxes[1].percentage`. */
export function checkedTaxes(input: readonly TaxDefinition[]): readonly TaxDefinition[] {
  const errors: FieldErrorInput = {};
  if (!Array.isArray(input) || input.length > MAX_TAXES)
    throw new ValidationError({
      taxes: [errorText("taxLimit", `Keep at most ${MAX_TAXES} taxes.`, { max: `${MAX_TAXES}` })],
    });
  const seen = new Set<string>();
  const taxes = input.map((entry, index) => {
    const name = typeof entry?.name === "string" ? entry.name.trim() : "";
    const percentage = entry?.percentage;
    const key = foldCase(name);
    if (!name || name.length > MAX_NAME)
      errors[`taxes[${index}].name`] = [
        errorText("taxName", `Enter a name of at most ${MAX_NAME} characters.`, {
          max: `${MAX_NAME}`,
        }),
      ];
    else if (seen.has(key))
      errors[`taxes[${index}].name`] = [errorText("taxNameTaken", "This tax name already exists.")];
    seen.add(key);
    if (
      typeof percentage !== "number" ||
      !(percentage >= 0 && percentage <= 100) ||
      Number(percentage.toFixed(MAX_DECIMALS)) !== percentage
    )
      errors[`taxes[${index}].percentage`] = [
        errorText("taxRate", "Enter a rate between 0 and 100 with at most 3 decimals."),
      ];
    return { name, percentage };
  });
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return taxes;
}

/** Rates of the document taxes. Documents from before they were stored used the fixed list. */
export function headerTaxRates(
  fields: Readonly<Record<string, unknown>> | undefined,
): readonly TaxDefinition[] {
  if (!fields) return [];
  if (Array.isArray(fields.Header_Tax_Rates)) return fields.Header_Tax_Rates as TaxDefinition[];
  const names = Array.isArray(fields.Header_Tax) ? fields.Header_Tax : [];
  return legacyTaxes.filter((tax) => names.includes(tax.name));
}
