import type { ClientPermissions } from "@/lib/access";

/**
 * Whether the record page offers Convert. The profile's convert tool is about leads only;
 * a quote becomes an invoice, so it needs the right to create one.
 */
export function mayConvert(
  moduleApiName: string,
  modules: ClientPermissions["modules"] | undefined,
): boolean {
  if (moduleApiName === "Leads") return modules?.Leads?.convert ?? true;
  return modules?.Invoices?.create ?? true;
}
