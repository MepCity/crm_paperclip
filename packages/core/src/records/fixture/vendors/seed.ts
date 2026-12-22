import type { FieldValue, RecordData } from "../../contract";
import { vendorsMetadata } from "./metadata";
import { vendorsPicklists } from "./picklists";

export const fixtureVendorId = (index: number) => String(370000000000000000n + BigInt(index));
export const fixtureVendorName = (index: number) => `Vendor ${String(index + 1).padStart(3, "0")}`;
export const fullName = (fields: Readonly<Record<string, FieldValue>>) =>
  String(fields.Vendor_Name ?? "");

export function generateFixtureVendors(now: Date): RecordData[] {
  const accounts = vendorsPicklists.GL_Account ?? [];
  return Array.from({ length: 30 }, (_, index) => {
    const id = fixtureVendorId(index);
    const fields: Record<string, FieldValue> = Object.fromEntries(
      vendorsMetadata.fields.map((field) => [field.apiName, null]),
    );
    Object.assign(fields, {
      id,
      Vendor_Name: fixtureVendorName(index),
      Phone: `+90 555 000 ${String(index).padStart(4, "0")}`,
      Email: `vendor-${index + 1}@example.test`,
      Website: "https://example.test",
      Category: index % 2 === 0 ? "Hardware" : "Services",
      GL_Account: accounts[index % accounts.length]?.storedValue ?? null,
      Email_Opt_Out: false,
      Street: `${index + 1} Sample Street`,
      City: "Sample City",
      Created_Time: new Date(now.getTime() - index * 86400000).toISOString(),
      Modified_Time: now.toISOString(),
      Locked__s: index === 1,
    });
    return { id, fields };
  });
}
