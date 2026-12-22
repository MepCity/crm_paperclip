/** Modules whose records can come from a web form. */
export function isWebformUsageSupported(module: string): boolean {
  return module === "Leads" || module === "Contacts" || module === "Cases";
}
