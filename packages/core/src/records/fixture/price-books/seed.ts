import type { FieldValue, RecordData } from "../../contract";
import { priceBooksMetadata } from "./metadata";

export const fixturePriceBookId = (index: number) => String(380000000000000000n + BigInt(index));
export const fullName = (fields: Readonly<Record<string, FieldValue>>) =>
  String(fields.Price_Book_Name ?? "");

/** Books alternate between both pricing models; the last one is inactive. */
export function generateFixturePriceBooks(now: Date): RecordData[] {
  return Array.from({ length: 6 }, (_, index) => {
    const id = fixturePriceBookId(index);
    const fields: Record<string, FieldValue> = Object.fromEntries(
      priceBooksMetadata.fields.map((field) => [field.apiName, null]),
    );
    Object.assign(fields, {
      id,
      Price_Book_Name: `Price Book ${index + 1}`,
      Active: index !== 5,
      Pricing_Model: index % 2 === 0 ? "Flat" : "Differential",
      Pricing_Details: [
        { id: `price-range-${index}-0`, From_Range: 1, To_Range: 10, Discount: 5 },
        { id: `price-range-${index}-1`, From_Range: 11, To_Range: 100, Discount: 10 },
      ],
      Created_Time: new Date(now.getTime() - index * 86400000).toISOString(),
      Modified_Time: now.toISOString(),
      Locked__s: index === 1,
    });
    return { id, fields };
  });
}
