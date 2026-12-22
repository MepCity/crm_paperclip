import type { FieldValue, RecordData } from "../../contract";
import { seedDocument, seedLinks } from "../line-item-seed";
import { fixtureVendorId, fixtureVendorName } from "../vendors/seed";
import { purchaseOrdersMetadata } from "./metadata";
import { purchaseOrdersPicklists } from "./picklists";

export const fixturePurchaseOrderId = (index: number) =>
  String(410000000000000000n + BigInt(index));
export const fullName = (fields: Readonly<Record<string, FieldValue>>) =>
  String(fields.Subject ?? "");

export function generateFixturePurchaseOrders(now: Date): RecordData[] {
  return Array.from({ length: 20 }, (_, index) => {
    const id = fixturePurchaseOrderId(index);
    const fields: Record<string, FieldValue> = Object.fromEntries(
      purchaseOrdersMetadata.fields.map((field) => [field.apiName, null]),
    );
    for (const name of ["Carrier", "Status"]) {
      const options = purchaseOrdersPicklists[name] ?? [];
      fields[name] = options[index % options.length]?.storedValue ?? null;
    }
    const day = (offset: number) =>
      new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
    Object.assign(
      fields,
      { Contact_Name: seedLinks(index).Contact_Name ?? null },
      seedDocument(index, "Purchase_Items"),
      {
        id,
        Subject: `Purchase Order ${index + 1}`,
        PO_Number: `PO-${index + 1}`,
        Vendor_Name: {
          module: "Vendors",
          id: fixtureVendorId(index % 10),
          name: fixtureVendorName(index % 10),
        },
        PO_Date: day(-index),
        Due_Date: day(30 - index * 3),
        Billing_Street: `${index + 1} Sample Street`,
        Billing_City: "Sample City",
        Shipping_Street: `${index + 1} Sample Street`,
        Shipping_City: "Sample City",
        Created_Time: new Date(now.getTime() - index * 86400000).toISOString(),
        Modified_Time: now.toISOString(),
        Locked__s: index === 1,
      },
    );
    return { id, fields };
  });
}
