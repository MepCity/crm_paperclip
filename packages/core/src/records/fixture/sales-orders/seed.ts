import type { FieldValue, RecordData } from "../../contract";
import { seedDeal, seedDocument, seedLinks } from "../line-item-seed";
import { salesOrdersMetadata } from "./metadata";
import { salesOrdersPicklists } from "./picklists";

export const fixtureSalesOrderId = (index: number) => String(390000000000000000n + BigInt(index));
export const fullName = (fields: Readonly<Record<string, FieldValue>>) =>
  String(fields.Subject ?? "");

export function generateFixtureSalesOrders(now: Date): RecordData[] {
  return Array.from({ length: 20 }, (_, index) => {
    const id = fixtureSalesOrderId(index);
    const fields: Record<string, FieldValue> = Object.fromEntries(
      salesOrdersMetadata.fields.map((field) => [field.apiName, null]),
    );
    for (const name of ["Carrier", "Status"]) {
      const options = salesOrdersPicklists[name] ?? [];
      fields[name] = options[index % options.length]?.storedValue ?? null;
    }
    const day = (offset: number) =>
      new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
    Object.assign(fields, seedLinks(index), seedDocument(index, "Ordered_Items"), {
      id,
      Subject: `Sales Order ${index + 1}`,
      Deal_Name: seedDeal(index),
      Due_Date: day(30 - index * 3),
      Billing_Street: `${index + 1} Sample Street`,
      Billing_City: "Sample City",
      Shipping_Street: `${index + 1} Sample Street`,
      Shipping_City: "Sample City",
      Created_Time: new Date(now.getTime() - index * 86400000).toISOString(),
      Modified_Time: now.toISOString(),
      Locked__s: index === 1,
    });
    return { id, fields };
  });
}
