import { randomUUID } from "node:crypto";
import type { FieldValue, RecordInput } from "./contract";

export type RecordServiceContractSystemFields = {
  owner: string;
  createdBy: string;
  modifiedBy: string;
  createdTime: string;
  modifiedTime: string;
  lastActivityTime: string;
};

/** Writable field used to tag records in filters, pagination and tenancy tests. */
export type RecordServiceContractFilterMarker = {
  field: string;
  sample: string;
  updated: string;
  tenantOther: string;
};

export type RecordServiceContractPanelFiltersScenario = {
  textFields: readonly string[];
  numberFields: readonly string[];
  emptyCheckFields: readonly string[];
  booleanField: string;
  seedTextFields: readonly string[];
  /** Text fields that only store e-mail addresses; seeded and filtered with address values. */
  emailFields?: readonly string[];
  /** Text fields that accept only a web address. */
  websiteFields?: readonly string[];
  seedNumberFields: readonly string[];
  picklistField: string;
  picklistRowStatuses: readonly (string | null)[];
};

export type RecordServiceContractSortWithNumericScenario = {
  isolateField: string;
  /** Left out where `isolateField` is unique: the sorting cases need three equal values. */
  numericField?: string;
};

export type RecordServiceContractConnectedLookupScenario = {
  field: string;
  linkedModuleApiName: string;
  syntheticReferenceId: string;
  updatedReferenceId: string;
  contractLinkedReferenceId: string;
};

/** Scenarios that only apply when a module publishes the expected metadata shape. */
export type RecordServiceContractOptionalScenarios = {
  /** Writable date field published by the module. */
  date?: { field: string };
  singleModuleLookup?: {
    field: string;
    reference: { module: string; id: string; name?: string };
    expectedName?: string;
  };
  /** Harness-provisioned locked records discoverable by this boolean field. */
  lockedRecords?: { field: string };
  categoryView?: {
    picklistField: string;
    categoryTokenName: string;
    includedStatus: string;
    excludedStatus: string;
    siblingStatus: string;
  };
  picklistPanel?: {
    picklistField: string;
    membershipValues: readonly string[];
    rowStatuses: readonly (string | null)[];
  };
  statusCategoryTokens?: {
    picklistField: string;
    textField: string;
    junkCategoryName: string;
    openCategoryName: string;
    junkStatus: string;
    contactedStatus: string;
    notQualifiedStatus: string;
  };
  massUpdateInvalidPicklist?: {
    field: string;
    value: string;
  };
  panelFilters?: RecordServiceContractPanelFiltersScenario;
  sortWithNumeric?: RecordServiceContractSortWithNumericScenario;
  connectedLookup?: RecordServiceContractConnectedLookupScenario;
  /** Invalid Owner payload shaped as a connected-module reference (module-specific). */
  ownerInvalidConnectedReference?: { module: string; id: string };
  massUpdateScenario?: { field: string; value: FieldValue };
  /** Only some members can own a record, so the cases that hand it to anyone do not apply. */
  limitedOwners?: boolean;
  massUpdateClearablePhone?: string;
  massUpdateInvalidNumeric?: string;
  lengthValidationField?: string;
  filterValidationPicklist?: string;
  filterValidationBoolean?: string;
  /** The module has no pick list, so there is nothing to group its records by. */
  noPicklist?: true;
};

export type RecordServiceContractModuleDefinition = {
  apiName: string;
  singularLabel: string;
  pluralLabel: string;
  expectedFieldCount: number;
  buildMinimalValidInput: (extra?: RecordInput) => RecordInput;
  systemFields: RecordServiceContractSystemFields;
  filterMarker: RecordServiceContractFilterMarker;
  duplicatePermittedField: string;
  sortFields: readonly [string, string];
  /** When set, each field's `unique` flag must match membership in this list. */
  expectedUniqueFields?: readonly string[];
  typeValidationCases: readonly (readonly [string, FieldValue])[];
  optional?: RecordServiceContractOptionalScenarios;
};

const leadsSystemFields: RecordServiceContractSystemFields = {
  owner: "Owner",
  createdBy: "Created_By",
  modifiedBy: "Modified_By",
  createdTime: "Created_Time",
  modifiedTime: "Modified_Time",
  lastActivityTime: "Last_Activity_Time",
};

export const leadsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Leads",
  singularLabel: "Lead",
  pluralLabel: "Leads",
  expectedFieldCount: 58,
  buildMinimalValidInput: (extra = {}) => ({
    Last_Name: "Contract Lead",
    Company: "Contract Company",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Company",
    sample: "Contract Company",
    updated: "Updated Company",
    tenantOther: "Other Company",
  },
  sortFields: ["Company", "No_of_Employees"],
  duplicatePermittedField: "Email",
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Company", 3],
    ["No_of_Employees", 1.5],
    ["Annual_Revenue", "3"],
    ["Email_Opt_Out", "false"],
    ["Connected_To__s", 3],
  ],
  optional: {
    lockedRecords: { field: "Locked__s" },
    categoryView: {
      picklistField: "Lead_Status",
      categoryTokenName: "Junk",
      includedStatus: "Junk Lead",
      excludedStatus: "Not Qualified",
      siblingStatus: "Junk Lead",
    },
    picklistPanel: {
      picklistField: "Lead_Status",
      membershipValues: ["Contacted", "Not Qualified"],
      rowStatuses: ["Contacted", "Junk Lead", null, "Contacted"],
    },
    statusCategoryTokens: {
      picklistField: "Lead_Status",
      textField: "First_Name",
      junkCategoryName: "Junk",
      openCategoryName: "Open",
      junkStatus: "Junk Lead",
      contactedStatus: "Contacted",
      notQualifiedStatus: "Not Qualified",
    },
    massUpdateInvalidPicklist: {
      field: "Lead_Status",
      value: "Unknown Option",
    },
    panelFilters: {
      textFields: ["First_Name", "Email", "Phone", "Website", "Description"],
      numberFields: ["Annual_Revenue", "No_of_Employees", "Latitude"],
      emptyCheckFields: ["First_Name", "Lead_Status", "Annual_Revenue", "Email_Opt_Out"],
      booleanField: "Email_Opt_Out",
      seedTextFields: ["First_Name", "Email", "Phone", "Website", "Description"],
      emailFields: ["Email"],
      websiteFields: ["Website"],
      seedNumberFields: ["Annual_Revenue", "No_of_Employees", "Latitude"],
      picklistField: "Lead_Status",
      picklistRowStatuses: ["Contacted", "Junk Lead", null, "Contacted"],
    },
    sortWithNumeric: {
      isolateField: "Email",
      numericField: "No_of_Employees",
    },
    connectedLookup: {
      field: "Connected_To__s",
      linkedModuleApiName: "Contacts",
      syntheticReferenceId: "synthetic-contact",
      updatedReferenceId: "updated-contact",
      contractLinkedReferenceId: "contract-linked-contact",
    },
    ownerInvalidConnectedReference: { module: "Contacts", id: "second-member" },
    massUpdateClearablePhone: "Phone",
    massUpdateInvalidNumeric: "No_of_Employees",
    filterValidationPicklist: "Lead_Status",
    filterValidationBoolean: "Email_Opt_Out",
  },
};

const contactsSystemFields: RecordServiceContractSystemFields = {
  owner: "Owner",
  createdBy: "Created_By",
  modifiedBy: "Modified_By",
  createdTime: "Created_Time",
  modifiedTime: "Modified_Time",
  lastActivityTime: "Last_Activity_Time",
};

export const contactsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Contacts",
  singularLabel: "Contact",
  pluralLabel: "Contacts",
  expectedFieldCount: 61,
  buildMinimalValidInput: (extra = {}) => ({
    Last_Name: "Contract Contact",
    ...extra,
  }),
  systemFields: contactsSystemFields,
  filterMarker: {
    field: "Title",
    sample: "Contract Title",
    updated: "Updated Title",
    tenantOther: "Other Title",
  },
  sortFields: ["Last_Name", "Title"],
  duplicatePermittedField: "Description",
  expectedUniqueFields: ["Email"],
  typeValidationCases: [
    ["Last_Name", 3],
    ["Date_of_Birth", "not-a-date"],
    ["Email_Opt_Out", "false"],
    ["Account_Name", "account"],
  ],
  optional: {
    date: { field: "Date_of_Birth" },
    lockedRecords: { field: "Locked__s" },
    massUpdateClearablePhone: "Phone",
    lengthValidationField: "Last_Name",
    singleModuleLookup: {
      field: "Reporting_To",
      reference: { module: "Contacts", id: "300000000000000000" },
      expectedName: "Sample 001 Contact 001",
    },
  },
};

export const accountsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Accounts",
  singularLabel: "Account",
  pluralLabel: "Accounts",
  expectedFieldCount: 53,
  buildMinimalValidInput: (extra = {}) => ({ Account_Name: "Contract Account", ...extra }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Account_Site",
    sample: "Contract Site",
    updated: "Updated Site",
    tenantOther: "Other Site",
  },
  sortFields: ["Account_Site", "Employees"],
  duplicatePermittedField: "Account_Name",
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Account_Name", 3],
    ["Employees", 1.5],
    ["Annual_Revenue", "3"],
    ["Parent_Account", "account"],
  ],
  optional: {
    lockedRecords: { field: "Locked__s" },
    massUpdateClearablePhone: "Phone",
    massUpdateInvalidNumeric: "Employees",
    lengthValidationField: "Account_Name",
    sortWithNumeric: {
      isolateField: "Account_Name",
      numericField: "Employees",
    },
    singleModuleLookup: {
      field: "Parent_Account",
      reference: { module: "Accounts", id: "500000000000000000" },
      expectedName: "Account 001",
    },
  },
};

export const dealsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Deals",
  singularLabel: "Deal",
  pluralLabel: "Deals",
  expectedFieldCount: 31,
  buildMinimalValidInput: (extra = {}) => ({
    Deal_Name: "Contract Deal",
    Stage: "Qualification",
    Closing_Date: "2026-12-15",
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Next_Step",
    sample: "Contract Step",
    updated: "Updated Step",
    tenantOther: "Other Step",
  },
  sortFields: ["Next_Step", "Amount"],
  duplicatePermittedField: "Deal_Name",
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Deal_Name", 3],
    ["Probability", 1.5],
    ["Amount", "3"],
    ["Account_Name", "account"],
  ],
  optional: {
    date: { field: "Closing_Date" },
    lockedRecords: { field: "Locked__s" },
    lengthValidationField: "Deal_Name",
    singleModuleLookup: {
      field: "Account_Name",
      reference: { module: "Accounts", id: "500000000000000000" },
      expectedName: "Account 001",
    },
  },
};

export const tasksRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Tasks",
  singularLabel: "Task",
  pluralLabel: "Tasks",
  expectedFieldCount: 24,
  buildMinimalValidInput: (extra = {}) => ({ Subject: "Contract Task", ...extra }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Description",
    sample: "Contract marker",
    updated: "Updated marker",
    tenantOther: "Other marker",
  },
  sortFields: ["Subject", "Due_Date"],
  duplicatePermittedField: "Subject",
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Subject", 3],
    ["Due_Date", false],
    ["Send_Notification_Email", "false"],
    ["Who_Id", "contact"],
    ["Remind_At", "alarm"],
    ["Recurring_Activity", 3],
  ],
  optional: {
    date: { field: "Due_Date" },
    lockedRecords: { field: "Locked__s" },
    lengthValidationField: "Subject",
    massUpdateScenario: { field: "Priority", value: "High" },
    massUpdateInvalidPicklist: { field: "Priority", value: "Unknown" },
    singleModuleLookup: {
      field: "Who_Id",
      reference: { module: "Contacts", id: "300000000000000000" },
      expectedName: "Sample 001 Contact 001",
    },
  },
};

export const eventsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Events",
  singularLabel: "Meeting",
  pluralLabel: "Meetings",
  expectedFieldCount: 34,
  buildMinimalValidInput: (extra = {}) => ({
    Event_Title: "Contract Meeting",
    Meeting_Venue__s: "In-office",
    Start_DateTime: "2026-01-15T12:00:00.000Z",
    End_DateTime: "2026-01-15T13:00:00.000Z",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Venue",
    sample: "Contract marker",
    updated: "Updated marker",
    tenantOther: "Other marker",
  },
  sortFields: ["Event_Title", "Start_DateTime"],
  duplicatePermittedField: "Event_Title",
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Event_Title", 3],
    ["All_day", "false"],
    ["Start_DateTime", false],
    ["Who_Id", "contact"],
    ["Remind_At", {}],
    ["Participants", "123"],
  ],
  optional: {
    lengthValidationField: "Event_Title",
    singleModuleLookup: {
      field: "Who_Id",
      reference: { module: "Contacts", id: "300000000000000000" },
      expectedName: "Sample 001 Contact 001",
    },
  },
};

export const callsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Calls",
  singularLabel: "Call",
  pluralLabel: "Calls",
  expectedFieldCount: 26,
  buildMinimalValidInput: (extra = {}) => ({
    Call_Type: "Outbound",
    Call_Start_Time: "2026-01-15T10:00:00.000Z",
    Call_Duration: "05:00",
    Outgoing_Call_Status: "Completed",
    Subject: "Contract Call",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Description",
    sample: "Contract marker",
    updated: "Updated marker",
    tenantOther: "Other marker",
  },
  sortFields: ["Subject", "Call_Start_Time"],
  duplicatePermittedField: "Subject",
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Subject", 3],
    ["Call_Start_Time", false],
    ["Call_Duration_in_seconds", "5"],
    ["CTI_Entry", "false"],
    ["Who_Id", "contact"],
  ],
  optional: {
    lengthValidationField: "Subject",
    massUpdateScenario: { field: "Call_Purpose", value: "Prospecting" },
    massUpdateInvalidPicklist: { field: "Call_Purpose", value: "Unknown" },
    singleModuleLookup: {
      field: "Who_Id",
      reference: { module: "Contacts", id: "300000000000000000" },
      expectedName: "Sample 001 Contact 001",
    },
  },
};

export const campaignsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Campaigns",
  singularLabel: "Campaign",
  pluralLabel: "Campaigns",
  expectedFieldCount: 21,
  buildMinimalValidInput: (extra = {}) => ({
    Type: "Conference",
    Campaign_Name: "Contract Campaign",
    Description: "Contract marker",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Description",
    sample: "Contract marker",
    updated: "Updated marker",
    tenantOther: "Other marker",
  },
  duplicatePermittedField: "Campaign_Name",
  sortFields: ["Campaign_Name", "Start_Date"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Campaign_Name", 3],
    ["Num_sent", 3],
    ["Expected_Revenue", "3"],
    ["Parent_Campaign", "campaign"],
  ],
  optional: {
    date: { field: "Start_Date" },
    lengthValidationField: "Campaign_Name",
    massUpdateScenario: { field: "Status", value: "Active" },
    massUpdateInvalidPicklist: { field: "Status", value: "Unknown" },
    connectedLookup: {
      field: "Connected_To__s",
      linkedModuleApiName: "Contacts",
      syntheticReferenceId: "synthetic-contact",
      updatedReferenceId: "updated-contact",
      contractLinkedReferenceId: "contract-linked-contact",
    },
  },
};

export const casesRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Cases",
  singularLabel: "Case",
  pluralLabel: "Cases",
  expectedFieldCount: 30,
  buildMinimalValidInput: (extra = {}) => ({
    Subject: "Example case",
    Status: "New",
    Case_Origin: "Email",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Subject",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  sortFields: ["Subject", "Status"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Subject", 1],
    ["Locked__s", "true"],
    ["No_of_comments", "one"],
  ],
};

export const solutionsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Solutions",
  singularLabel: "Solution",
  pluralLabel: "Solutions",
  expectedFieldCount: 20,
  buildMinimalValidInput: (extra = {}) => ({
    Question: "Example question",
    Answer: "Example answer",
    Solution_Title: "Example solution",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Solution_Title",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Answer",
  sortFields: ["Solution_Title", "Status"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Solution_Title", 1],
    ["Locked__s", "true"],
    ["No_of_comments", "one"],
  ],
};

const sampleLine = {
  Product_Name: { module: "Products", id: "310000000000000000" },
  Quantity: 2,
  List_Price: 100,
};

export const productsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Products",
  singularLabel: "Product",
  pluralLabel: "Products",
  expectedFieldCount: 32,
  // Product Name is unique (reference metadata), so every contract product gets its own name and
  // the filter marker lives in Product Code, which several products may share.
  buildMinimalValidInput: (extra = {}) => ({
    Product_Name: `Example product ${randomUUID()}`,
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Product_Code",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  optional: { massUpdateScenario: { field: "Product_Code", value: "P-MASS" } },
  sortFields: ["Product_Name", "Unit_Price"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Product_Name", 1],
    ["Locked__s", "true"],
    ["Unit_Price", "ten"],
  ],
};

export const quotesRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Quotes",
  singularLabel: "Quote",
  pluralLabel: "Quotes",
  expectedFieldCount: 51,
  buildMinimalValidInput: (extra = {}) => ({
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    Subject: "Example quote",
    Quoted_Items: [sampleLine],
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Subject",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  sortFields: ["Subject", "Quote_Stage"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Subject", 1],
    ["Locked__s", "true"],
    ["Valid_Till", "tomorrow"],
  ],
};

export const invoicesRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Invoices",
  singularLabel: "Invoice",
  pluralLabel: "Invoices",
  expectedFieldCount: 54,
  buildMinimalValidInput: (extra = {}) => ({
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    Subject: "Example invoice",
    Invoiced_Items: [sampleLine],
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Subject",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  sortFields: ["Subject", "Status"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Subject", 1],
    ["Locked__s", "true"],
    ["Due_Date", "soon"],
  ],
};

export const salesOrdersRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Sales_Orders",
  singularLabel: "Sales Order",
  pluralLabel: "Sales Orders",
  expectedFieldCount: 56,
  buildMinimalValidInput: (extra = {}) => ({
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    Subject: "Example sales order",
    Ordered_Items: [sampleLine],
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Subject",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  sortFields: ["Subject", "Status"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Subject", 1],
    ["Locked__s", "true"],
    ["Due_Date", "soon"],
  ],
};

export const purchaseOrdersRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Purchase_Orders",
  singularLabel: "Purchase Order",
  pluralLabel: "Purchase Orders",
  expectedFieldCount: 54,
  buildMinimalValidInput: (extra = {}) => ({
    Vendor_Name: { module: "Vendors", id: "370000000000000000" },
    Subject: "Example purchase order",
    Purchase_Items: [sampleLine],
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Subject",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  sortFields: ["Subject", "Status"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Subject", 1],
    ["Locked__s", "true"],
    ["PO_Date", "soon"],
  ],
};

export const vendorsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Vendors",
  singularLabel: "Vendor",
  pluralLabel: "Vendors",
  expectedFieldCount: 32,
  buildMinimalValidInput: (extra = {}) => ({
    Vendor_Name: "Example vendor",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Vendor_Name",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  sortFields: ["Vendor_Name", "Category"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Vendor_Name", 1],
    ["Locked__s", "true"],
    ["Email_Opt_Out", "no"],
  ],
};

export const priceBooksRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Price_Books",
  singularLabel: "Price Book",
  pluralLabel: "Price Books",
  expectedFieldCount: 14,
  buildMinimalValidInput: (extra = {}) => ({
    Price_Book_Name: "Example price book",
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Price_Book_Name",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  sortFields: ["Price_Book_Name", "Pricing_Model"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Price_Book_Name", 1],
    ["Locked__s", "true"],
    ["Active", "no"],
  ],
};

const partnerModule = (
  definition: Pick<
    RecordServiceContractModuleDefinition,
    | "apiName"
    | "singularLabel"
    | "pluralLabel"
    | "expectedFieldCount"
    | "buildMinimalValidInput"
    | "sortFields"
    | "typeValidationCases"
  >,
): RecordServiceContractModuleDefinition => ({
  ...definition,
  systemFields: leadsSystemFields,
  filterMarker: {
    field: definition.sortFields[0],
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  optional: {
    massUpdateScenario: { field: "Description", value: "Mass Updated" },
    ...(definition.apiName === "Partner_Contacts" ? { noPicklist: true as const } : {}),
  },
  expectedUniqueFields: [],
});
const SAMPLE_PARTNER = { module: "Partner_Companies", id: "480000000000000000" };

export const partnerCompaniesRecordServiceContractModule = partnerModule({
  apiName: "Partner_Companies",
  singularLabel: "Partner Company",
  pluralLabel: "Partner Companies",
  expectedFieldCount: 22,
  buildMinimalValidInput: (extra = {}) => ({
    Partner_Company_Name: "Example partner",
    Partner_Status: "Engaged",
    Email: "partner@example.test",
    ...extra,
  }),
  sortFields: ["Partner_Company_Name", "City"],
  typeValidationCases: [
    ["Partner_Company_Name", 1],
    ["Exclusive_Partner", "no"],
    ["Email", "nobody"],
  ],
});

export const partnerContactsRecordServiceContractModule = partnerModule({
  apiName: "Partner_Contacts",
  singularLabel: "Partner Contact",
  pluralLabel: "Partner Contacts",
  expectedFieldCount: 17,
  buildMinimalValidInput: (extra = {}) => ({
    Partner_Company: SAMPLE_PARTNER,
    Last_Name: "Example person",
    Email: "person@example.test",
    ...extra,
  }),
  sortFields: ["Last_Name", "Title"],
  typeValidationCases: [
    ["Last_Name", 1],
    ["Partner_Company", { module: "Accounts", id: "1" }],
    ["Email", "nobody"],
  ],
});

export const dealRegistrationsRecordServiceContractModule = partnerModule({
  apiName: "Deal_Registrations",
  singularLabel: "Deal Registration",
  pluralLabel: "Deal Registrations",
  expectedFieldCount: 29,
  buildMinimalValidInput: (extra = {}) => ({
    Registration_Name: "Example registration",
    Partner_Company: SAMPLE_PARTNER,
    Customer_Type: "New Customer",
    Customer_Company: "Example customer",
    Email: "customer@example.test",
    Closing_Date: "2027-01-31",
    ...extra,
  }),
  sortFields: ["Registration_Name", "Customer_Company"],
  typeValidationCases: [
    ["Registration_Name", 1],
    ["Amount", "much"],
    // Only a decision writes it.
    ["Status", "Approved"],
  ],
});

export const projectsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Projects",
  singularLabel: "Project",
  pluralLabel: "Projects",
  expectedFieldCount: 22,
  buildMinimalValidInput: (extra = {}) => ({ Project_Name: "Example project", ...extra }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Project_Name",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Description",
  optional: { massUpdateScenario: { field: "Description", value: "Mass Updated" } },
  sortFields: ["Project_Name", "Status"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Project_Name", 1],
    ["Locked__s", "true"],
    ["Budget", "much"],
  ],
};

let bookedDays = 0;
/** Eleven in Istanbul on the next working day not used yet: one member is never booked twice. */
function nextFreeStart(): string {
  const day = bookedDays++;
  const monday = Date.UTC(2029, 0, 1, 8);
  const days = Math.floor(day / 5) * 7 + (day % 5);
  return new Date(monday + days * 86_400_000).toISOString();
}

export const appointmentsRecordServiceContractModule: RecordServiceContractModuleDefinition = {
  apiName: "Appointments__s",
  singularLabel: "Appointment",
  pluralLabel: "Appointments",
  expectedFieldCount: 30,
  buildMinimalValidInput: (extra = {}) => ({
    Appointment_Name: "Example appointment",
    Appointment_For: { module: "Contacts", id: "300000000000000000" },
    Service_Name: { module: "Services__s", id: "420000000000000000" },
    Appointment_Start_Time: nextFreeStart(),
    ...extra,
  }),
  systemFields: leadsSystemFields,
  filterMarker: {
    field: "Appointment_Name",
    sample: "Contract sample",
    updated: "Contract updated",
    tenantOther: "Other tenant",
  },
  duplicatePermittedField: "Additional_Information",
  optional: {
    limitedOwners: true,
    massUpdateScenario: { field: "Additional_Information", value: "Bring the papers" },
  },
  sortFields: ["Appointment_Name", "Location"],
  expectedUniqueFields: [],
  typeValidationCases: [
    ["Appointment_Name", 1],
    ["Locked__s", "true"],
    ["Appointment_Start_Time", "soon"],
  ],
};
