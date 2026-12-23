import { randomUUID } from "node:crypto";
import {
  type RecordServiceContractModuleDefinition,
  vendorsRecordServiceContractModule,
} from "./contract-suite-module";

/** A service needs members, so its smallest valid input depends on who is in the organization. */
export const servicesRecordServiceContractModule = (
  member: string,
): RecordServiceContractModuleDefinition => ({
  apiName: "Services__s",
  singularLabel: "Service",
  pluralLabel: "Services",
  expectedFieldCount: 29,
  // The name of a service is unique, so the filter marker lives in the description.
  buildMinimalValidInput: (extra = {}) => ({
    Service_Name: `Example service ${randomUUID()}`,
    Members: [member],
    Price: 100,
    ...extra,
  }),
  systemFields: vendorsRecordServiceContractModule.systemFields,
  filterMarker: {
    field: "Description",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  optional: { sortWithNumeric: { isolateField: "Service_Name" } },
  sortFields: ["Service_Name", "Location"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Service_Name", 1],
    ["Locked__s", "true"],
    ["Job_Sheet_Required", "no"],
  ],
});
