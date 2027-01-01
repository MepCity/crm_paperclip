import { isMadeModule } from "./made-modules";

/**
 * The modules whose duplicates can be found and merged, as measured on the reference CRM. Client-safe:
 * the menus of the lists and of the record pages and the record service all ask here. Anything else,
 * such as an order that others were made from, is never merged.
 */
const MERGED_MODULES: ReadonlySet<string> = new Set([
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Vendors",
]);

export const canMergeRecords = (module: string): boolean =>
  MERGED_MODULES.has(module) || isMadeModule(module);
