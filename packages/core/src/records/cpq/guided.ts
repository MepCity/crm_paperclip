import type { Criteria, FieldDefinition, FieldValue, RecordData, RecordReader } from "../contract";
import {
  type GuidedAnswer,
  type GuidedFlow,
  type GuidedProduct,
  guidedInputKind,
  PRODUCTS_SHOWN,
} from "./model";

const none = (value: unknown) => value === null || value === undefined || value === "";

type Leaf = Extract<Criteria, { field: string }>;

/** What an answer asks of a field, or null when the question was left open. */
export function answerCriteria(field: FieldDefinition, answer: GuidedAnswer): Criteria | null {
  const leaf = (comparator: Leaf["comparator"], value: FieldValue): Criteria => ({
    field: field.apiName,
    comparator,
    value,
  });
  switch (guidedInputKind(field)) {
    case "options": {
      const wanted = answer.options ?? [];
      return wanted.length
        ? { groupOperator: "or", group: wanted.map((one) => leaf("equal", one)) }
        : null;
    }
    case "range": {
      const ends = [
        ...(none(answer.from) ? [] : [leaf("greater_equal", answer.from as number)]),
        ...(none(answer.to) ? [] : [leaf("less_equal", answer.to as number)]),
      ];
      return ends.length ? { groupOperator: "and", group: ends } : null;
    }
    case "flag":
      return typeof answer.flag === "boolean" ? leaf("equal", answer.flag) : null;
    case "text":
      return answer.text?.trim() ? leaf("contains", answer.text.trim()) : null;
    default:
      return null;
  }
}

const COLUMNS = ["Product_Name", "Product_Code", "Unit_Price", "Description", "Taxable", "Tax"];

/**
 * The active products that fit every answer so far, as the reader may see them. `more` tells how
 * many there are beyond those that are shown.
 */
export async function guidedProducts(
  flow: Pick<GuidedFlow, "questions">,
  answers: readonly GuidedAnswer[],
  records: RecordReader,
  fields: (module: string) => Promise<readonly FieldDefinition[]>,
): Promise<{ products: GuidedProduct[]; total: number }> {
  const asked: Record<"Products" | "Vendors", Criteria[]> = { Products: [], Vendors: [] };
  for (const answer of answers) {
    const input = flow.questions[answer.question]?.inputs[answer.input];
    if (!input) continue;
    // A field the reader may not see is not among these, so nobody can ask about its values.
    const field = (await fields(input.module)).find(({ apiName }) => apiName === input.field);
    const criteria = field && answerCriteria(field, answer);
    if (criteria) asked[input.module].push(criteria);
  }
  const all = (group: Criteria[]): Criteria => ({ groupOperator: "and", group });
  const vendors = asked.Vendors.length
    ? new Set(
        (
          await records.readAll("Vendors", {
            filters: all(asked.Vendors),
            fields: ["Vendor_Name"],
          })
        ).map(({ id }) => id),
      )
    : null;
  const found = (
    await records.readAll("Products", {
      ...(asked.Products.length ? { filters: all(asked.Products) } : {}),
      fields: [...COLUMNS, "Vendor_Name", "Product_Active"],
    })
  ).filter(
    ({ fields: { Vendor_Name, Product_Active } }) =>
      Product_Active !== false &&
      (!vendors || vendors.has((Vendor_Name as { id?: string } | null)?.id ?? "")),
  );
  return { total: found.length, products: found.slice(0, PRODUCTS_SHOWN).map(productOf) };
}

const productOf = ({ id, fields }: RecordData): GuidedProduct => ({
  id,
  name: String(fields.Product_Name ?? ""),
  code: typeof fields.Product_Code === "string" ? fields.Product_Code : null,
  unitPrice: typeof fields.Unit_Price === "number" ? fields.Unit_Price : null,
  description: typeof fields.Description === "string" ? fields.Description : null,
  taxes: fields.Taxable === true && Array.isArray(fields.Tax) ? (fields.Tax as string[]) : [],
});
