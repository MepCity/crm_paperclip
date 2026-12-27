import type { RecordData } from "@crm/core/records";

export function productsRecordHeaderIdentity(record: RecordData): {
  title: string;
  subtitle?: string;
  recordNavigation: true;
} {
  const name = record.fields.Product_Name;
  const code = record.fields.Product_Code;
  return {
    title: typeof name === "string" ? name : "",
    ...(typeof code === "string" && code.trim() ? { subtitle: code.trim() } : {}),
    recordNavigation: true,
  };
}
