import type { MessageKey } from "@/i18n/catalogs";
import type { ProfileField } from "./port";

type Row = { field: ProfileField; name: MessageKey };

/** What a person edits about themselves, in the order of the page. */
export const personRows: readonly Row[] = [
  { field: "firstName", name: "settings.labels.firstName" },
  { field: "lastName", name: "settings.labels.lastName" },
  { field: "alias", name: "settings.labels.alias" },
  { field: "phone", name: "settings.labels.phone" },
  { field: "mobile", name: "settings.labels.mobile" },
  { field: "website", name: "settings.labels.website" },
  { field: "fax", name: "settings.labels.fax" },
  { field: "birthDate", name: "settings.labels.dateOfBirth" },
];

export const addressRows: readonly Row[] = [
  { field: "street", name: "settings.labels.street" },
  { field: "city", name: "settings.labels.city" },
  { field: "state", name: "settings.labels.state" },
  { field: "zipCode", name: "settings.labels.zipCode" },
  { field: "country", name: "settings.labels.country" },
];
