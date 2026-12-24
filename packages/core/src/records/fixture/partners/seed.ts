import { addDays } from "../../../format";
import type { FieldDefinition, FieldValue, RecordData } from "../../contract";
import {
  CUSTOMER_TYPES,
  PARTNER_COMPANIES,
  PARTNER_CONTACT_FIELD,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
  PARTNER_STATUSES,
  REGISTRATION_STATUSES,
} from "../../partners";
import { companiesMetadata, contactsMetadata, registrationsMetadata } from "./metadata";

export const fixturePartnerId = (index: number) => String(480000000000000000n + BigInt(index));
export const fixturePartnerContactId = (index: number) =>
  String(490000000000000000n + BigInt(index));

const row = (
  fields: readonly FieldDefinition[],
  id: string,
  now: Date,
  values: Record<string, FieldValue>,
): RecordData => ({
  id,
  fields: {
    ...Object.fromEntries(fields.map((field) => [field.apiName, null])),
    Locked__s: false,
    Created_Time: now.toISOString(),
    Modified_Time: now.toISOString(),
    ...values,
    id,
  },
});

export const generateFixturePartners = (now: Date): RecordData[] =>
  Array.from({ length: 3 }, (_, index) =>
    row(companiesMetadata.fields, fixturePartnerId(index), now, {
      Partner_Company_Name: `Partner ${index + 1}`,
      Partner_Status: PARTNER_STATUSES[5 - index] ?? null,
      Email: `partner-${index + 1}@example.test`,
      Phone: `+90 555 200 000${index}`,
      Website: "https://example.test",
      Exclusive_Partner: index === 0,
      Primary_Contact: null,
      Locked__s: index === 2,
    }),
  );

export const generateFixturePartnerContacts = (now: Date): RecordData[] =>
  Array.from({ length: 3 }, (_, index) =>
    row(contactsMetadata.fields, fixturePartnerContactId(index), now, {
      [PARTNER_FIELD]: { module: PARTNER_COMPANIES, id: fixturePartnerId(index) },
      First_Name: "Partner",
      Last_Name: `Person ${index + 1}`,
      Full_Name: `Partner Person ${index + 1}`,
      Email: `person-${index + 1}@example.test`,
      Locked__s: index === 2,
    }),
  );

export const generateFixtureRegistrations = (now: Date): RecordData[] =>
  Array.from({ length: 3 }, (_, index) =>
    row(registrationsMetadata.fields, String(495000000000000000n + BigInt(index)), now, {
      Registration_Name: `Registration ${index + 1}`,
      [PARTNER_FIELD]: { module: PARTNER_COMPANIES, id: fixturePartnerId(index) },
      [PARTNER_CONTACT_FIELD]: { module: PARTNER_CONTACTS, id: fixturePartnerContactId(index) },
      Customer_Type: CUSTOMER_TYPES[0],
      Customer_Company: `Customer ${index + 1}`,
      Email: `customer-${index + 1}@example.test`,
      Amount: 10_000 * (index + 1),
      Closing_Date: addDays(now.toISOString().slice(0, 10), 30),
      Status: REGISTRATION_STATUSES[0],
      Locked__s: index === 2,
    }),
  );
