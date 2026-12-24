import type {
  FieldDefinition,
  LayoutSection,
  ListView,
  ModuleMetadata,
  PicklistOption,
} from "../../contract";
import {
  CUSTOMER_TYPES,
  DEAL_REGISTRATIONS,
  PARTNER_COMPANIES,
  PARTNER_CONTACT_FIELD,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
  PARTNER_STATUSES,
  REGISTRATION_STATUSES,
  REJECT_REASONS,
} from "../../partners";
import { accountsPicklists } from "../accounts/picklists";

type Extra = Partial<FieldDefinition> & { quick?: true };
type Row = readonly [string, string, FieldDefinition["dataType"], Extra?];

const options = (values: readonly string[]): readonly PicklistOption[] =>
  values.map((value) => ({ displayValue: value, storedValue: value }));

function field([apiName, label, dataType, { quick, ...extra } = {}]: Row): FieldDefinition {
  const entered = !extra.readOnly;
  return {
    apiName,
    label,
    dataType,
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: { view: true, create: entered, edit: entered, quickCreate: quick === true },
    ...extra,
  };
}
const kept = (row: Row): FieldDefinition => ({
  ...field(row),
  views: { view: row[0] !== "Locked__s", create: false, edit: false, quickCreate: false },
});
const lookup = (module: string): Extra => ({ maxLength: 120, lookup: { module } });

const RECORD_FIELDS: readonly FieldDefinition[] = [
  kept(["Created_By", "Created By", "ownerlookup", { maxLength: 120 }]),
  kept(["Modified_By", "Modified By", "ownerlookup", { maxLength: 120 }]),
  kept(["Created_Time", "Created Time", "datetime", { maxLength: 120 }]),
  kept(["Modified_Time", "Modified Time", "datetime", { maxLength: 120 }]),
  kept(["Last_Activity_Time", "Last Activity Time", "datetime", { maxLength: 120 }]),
  kept(["Tag", "Tag", "text", { maxLength: 2000 }]),
  kept(["id", "Record Id", "bigint", { readOnly: true, maxLength: 18 }]),
  kept(["Locked__s", "Locked", "boolean", { readOnly: true, maxLength: 5 }]),
];
const RECORD_LEFT = ["Created_By", "Created_Time", "Tag"] as const;
const RECORD_RIGHT = ["Modified_By", "Modified_Time", "Last_Activity_Time", "id"] as const;

const section = (
  label: string,
  left: readonly string[],
  right?: readonly string[],
): LayoutSection => ({
  label,
  columnCount: right ? 2 : 1,
  columns: right ? [left, right] : [left],
  fields: [...left, ...(right ?? [])],
});

/** The two links to a partner, last in Leads, Accounts and Deals. */
const linkFields: readonly FieldDefinition[] = [
  field([PARTNER_FIELD, "Partner Company", "lookup", lookup(PARTNER_COMPANIES)]),
  field([PARTNER_CONTACT_FIELD, "Partner Contact", "lookup", lookup(PARTNER_CONTACTS)]),
];
export const withPartnerLinks = (metadata: ModuleMetadata): ModuleMetadata => ({
  ...metadata,
  fields: [...metadata.fields, ...linkFields],
  layout: [
    ...metadata.layout,
    section("Partner Information", [PARTNER_FIELD], [PARTNER_CONTACT_FIELD]),
  ],
});

export const companiesMetadata: ModuleMetadata = {
  apiName: PARTNER_COMPANIES,
  singularLabel: "Partner Company",
  pluralLabel: "Partner Companies",
  businessCardFields: [],
  fields: [
    field(["Owner", "Partner Company Owner", "ownerlookup", { maxLength: 120 }]),
    field([
      "Partner_Company_Name",
      "Partner Company Name",
      "text",
      { required: true, maxLength: 200, quick: true },
    ]),
    field([
      "Partner_Status",
      "Partner Status",
      "picklist",
      {
        required: true,
        maxLength: 120,
        massUpdate: true,
        quick: true,
        picklist: options(PARTNER_STATUSES),
        defaultValue: PARTNER_STATUSES[0],
      },
    ]),
    field(["Email", "Email", "email", { required: true, maxLength: 100, quick: true }]),
    field(["Phone", "Phone", "phone", { maxLength: 30, quick: true }]),
    field(["Website", "Website", "website", { maxLength: 255, quick: true }]),
    field(["Exclusive_Partner", "Exclusive Partner", "boolean", { massUpdate: true }]),
    field(["Primary_Contact", "Primary Partner Contact", "lookup", lookup(PARTNER_CONTACTS)]),
    field(["Street", "Street", "text", { maxLength: 250 }]),
    field(["City", "City", "text", { maxLength: 100, massUpdate: true }]),
    field([
      "State",
      "State / Province",
      "picklist",
      { maxLength: 120, picklist: accountsPicklists.Billing_State ?? [] },
    ]),
    field(["Zip_Code", "Zip / Postal Code", "text", { maxLength: 30 }]),
    field([
      "Country",
      "Country / Region",
      "picklist",
      { maxLength: 120, massUpdate: true, picklist: accountsPicklists.Billing_Country ?? [] },
    ]),
    field(["Description", "Description", "textarea", { maxLength: 32000, massUpdate: true }]),
    ...RECORD_FIELDS,
  ],
  layout: [
    section(
      "Partner Company Information",
      ["Owner", "Partner_Company_Name", "Partner_Status", "Exclusive_Partner", ...RECORD_LEFT],
      ["Primary_Contact", "Email", "Phone", "Website", ...RECORD_RIGHT],
    ),
    section("Address Information", ["Country", "Street", "City"], ["State", "Zip_Code"]),
    section("Description Information", ["Description"]),
  ],
};

export const contactsMetadata: ModuleMetadata = {
  apiName: PARTNER_CONTACTS,
  singularLabel: "Partner Contact",
  pluralLabel: "Partner Contacts",
  businessCardFields: [],
  fields: [
    field(["Owner", "Partner Contact Owner", "ownerlookup", { maxLength: 120 }]),
    field([
      PARTNER_FIELD,
      "Partner Company",
      "lookup",
      { ...lookup(PARTNER_COMPANIES), required: true, quick: true },
    ]),
    field(["First_Name", "First Name", "text", { maxLength: 40, quick: true }]),
    field(["Last_Name", "Last Name", "text", { required: true, maxLength: 80, quick: true }]),
    kept(["Full_Name", "Full Name", "text", { maxLength: 120 }]),
    field(["Email", "Email", "email", { required: true, maxLength: 100, quick: true }]),
    field(["Phone", "Phone", "phone", { maxLength: 30, quick: true }]),
    field(["Title", "Title", "text", { maxLength: 100, massUpdate: true }]),
    field(["Description", "Description", "textarea", { maxLength: 32000, massUpdate: true }]),
    ...RECORD_FIELDS,
  ],
  layout: [
    section(
      "Partner Contact Information",
      ["Owner", PARTNER_FIELD, "First_Name", "Last_Name", ...RECORD_LEFT],
      ["Email", "Phone", "Title", ...RECORD_RIGHT],
    ),
    section("Description Information", ["Description"]),
  ],
};

export const registrationsMetadata: ModuleMetadata = {
  apiName: DEAL_REGISTRATIONS,
  singularLabel: "Deal Registration",
  pluralLabel: "Deal Registrations",
  businessCardFields: [],
  fields: [
    field(["Owner", "Deal Registration Owner", "ownerlookup", { maxLength: 120 }]),
    field([
      "Registration_Name",
      "Registration Name",
      "text",
      { required: true, maxLength: 120, quick: true },
    ]),
    field([
      PARTNER_FIELD,
      "Partner Company",
      "lookup",
      { ...lookup(PARTNER_COMPANIES), required: true, quick: true },
    ]),
    field([PARTNER_CONTACT_FIELD, "Partner Contact", "lookup", lookup(PARTNER_CONTACTS)]),
    field([
      "Customer_Type",
      "Customer Type",
      "picklist",
      {
        required: true,
        maxLength: 120,
        quick: true,
        picklist: options(CUSTOMER_TYPES),
        defaultValue: CUSTOMER_TYPES[0],
      },
    ]),
    field([
      "Customer_Company",
      "Customer Company",
      "text",
      { required: true, maxLength: 200, quick: true },
    ]),
    field(["First_Name", "First Name", "text", { maxLength: 40 }]),
    field(["Last_Name", "Last Name", "text", { maxLength: 80 }]),
    field(["Email", "Email", "email", { required: true, maxLength: 100, quick: true }]),
    field(["Phone", "Phone", "phone", { maxLength: 30, quick: true }]),
    field(["Website", "Website", "website", { maxLength: 255 }]),
    field(["Amount", "Amount", "currency", { maxLength: 16, quick: true }]),
    field(["Closing_Date", "Closing Date", "date", { required: true, maxLength: 20, quick: true }]),
    field(["Description", "Description", "textarea", { maxLength: 32000, massUpdate: true }]),
    kept([
      "Status",
      "Status",
      "picklist",
      { readOnly: true, maxLength: 120, picklist: options(REGISTRATION_STATUSES) },
    ]),
    kept([
      "Reject_Reason",
      "Reject Reason",
      "picklist",
      { readOnly: true, maxLength: 120, picklist: options(REJECT_REASONS) },
    ]),
    kept(["Review_Comment", "Review Comment", "textarea", { readOnly: true, maxLength: 2000 }]),
    kept(["Reviewed_By", "Reviewed By", "ownerlookup", { readOnly: true, maxLength: 120 }]),
    kept(["Reviewed_Time", "Reviewed Time", "datetime", { readOnly: true, maxLength: 120 }]),
    kept([
      "Registered_Account",
      "Registered Account",
      "lookup",
      { ...lookup("Accounts"), readOnly: true },
    ]),
    kept(["Registered_Deal", "Registered Deal", "lookup", { ...lookup("Deals"), readOnly: true }]),
    ...RECORD_FIELDS,
  ],
  layout: [
    section(
      "Deal Registration Information",
      [
        "Owner",
        "Registration_Name",
        PARTNER_FIELD,
        PARTNER_CONTACT_FIELD,
        "Amount",
        ...RECORD_LEFT,
      ],
      ["Status", "Closing_Date", ...RECORD_RIGHT],
    ),
    section(
      "Customer Information",
      ["Customer_Type", "Customer_Company", "Website"],
      ["First_Name", "Last_Name", "Email", "Phone"],
    ),
    section(
      "Review",
      ["Reviewed_By", "Reviewed_Time", "Registered_Account", "Registered_Deal"],
      ["Reject_Reason", "Review_Comment"],
    ),
    section("Description Information", ["Description"]),
  ],
};

const views = (
  prefix: string,
  plural: string,
  columns: readonly string[],
  filtered: readonly (readonly [string, string, ListView["criteria"]])[],
): readonly ListView[] => {
  const view = (id: string, name: string, criteria: ListView["criteria"]): ListView => ({
    id,
    name,
    systemDefined: true,
    isDefault: criteria === null,
    columns: [...columns],
    criteria,
    sort: null,
  });
  return [
    view(`all-${prefix}`, `All ${plural}`, null),
    ...filtered.map((row) => view(...row)),
    view(`my-${prefix}`, `My ${plural}`, {
      field: "Owner",
      comparator: "equal",
      value: { token: "CURRENTUSER" },
    }),
    view(`all-locked-${prefix}`, `All Locked ${plural}`, {
      field: "Locked__s",
      comparator: "equal",
      value: true,
    }),
  ];
};

export const companiesViews = views(
  "partner-companies",
  "Partner Companies",
  ["Partner_Company_Name", "Partner_Status", "Email", "Phone", "Primary_Contact", "Owner"],
  [],
);
export const contactsViews = views(
  "partner-contacts",
  "Partner Contacts",
  ["Full_Name", PARTNER_FIELD, "Email", "Phone", "Title", "Owner"],
  [],
);
export const registrationsViews = views(
  "deal-registrations",
  "Deal Registrations",
  [
    "Registration_Name",
    PARTNER_FIELD,
    "Customer_Company",
    "Status",
    "Amount",
    "Closing_Date",
    "Owner",
  ],
  REGISTRATION_STATUSES.map(
    (status) =>
      [
        `${status.toLowerCase().replace(" ", "-")}-deal-registrations`,
        `${status} Deal Registrations`,
        { field: "Status", comparator: "equal", value: status },
      ] as const,
  ),
);
