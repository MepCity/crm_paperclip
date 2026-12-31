import type { FieldValue, ModuleRecordReference } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";

/** The lookup fields whose records the card introduces; a contact names its own company alike. */
export interface LinkedPartiesFields {
  company: string;
  contact: string;
}

/** A lookup the reader may know about; a restricted one looks like an empty one. */
export const linkOf = (value: FieldValue | undefined) => {
  if (!value || typeof value !== "object" || !("module" in value) || !("id" in value)) return null;
  const link = value as ModuleRecordReference;
  return isRestrictedId(link.id) ? null : link;
};
