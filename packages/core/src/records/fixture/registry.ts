import { LAST_ACTIVITY_TIME } from "../../activity-automation/record-activity";
import type { FieldValue, ListView, ModuleMetadata, RecordData, RecordInput } from "../contract";
import { MADE_NAME_FIELD, madeModuleNumber } from "../made-modules";
import { REGISTRATION_DECISION_FIELDS } from "../partners";
import { accountsMetadata } from "./accounts/metadata";
import { fullName as accountsFullName, generateFixtureAccounts } from "./accounts/seed";
import { accountsViews } from "./accounts/views";
import { appointmentsMetadata, appointmentsViews } from "./appointments/metadata";
import { appointmentsHooks } from "./appointments/rules";
import { fullName as appointmentsFullName, generateFixtureAppointments } from "./appointments/seed";
import { attachmentsHooks } from "./attachments/hooks";
import { attachmentsMetadata } from "./attachments/metadata";
import { generateFixtureAttachments } from "./attachments/seed";
import { callsHooks } from "./calls/hooks";
import { callsMetadata } from "./calls/metadata";
import { fullName as callsFullName, generateFixtureCalls } from "./calls/seed";
import { callsViews } from "./calls/views";
import { campaignMembersHooks } from "./campaign-members/hooks";
import { campaignMembersMetadata } from "./campaign-members/metadata";
import { generateFixtureCampaignMembers } from "./campaign-members/seed";
import { campaignsHooks } from "./campaigns/hooks";
import { campaignsMetadata } from "./campaigns/metadata";
import { fullName as campaignsFullName, generateFixtureCampaigns } from "./campaigns/seed";
import { campaignsViews } from "./campaigns/views";
import { casesMetadata } from "./cases/metadata";
import { fullName as casesFullName, generateFixtureCases } from "./cases/seed";
import { casesViews } from "./cases/views";
import { applyCommentRules } from "./comment-rules";
import { contactRolesHooks, transferContactRolesToMaster } from "./contact-roles/hooks";
import { contactRolesMetadata } from "./contact-roles/metadata";
import { contactRolesIdBase, generateFixtureContactRoles } from "./contact-roles/seed";
import { contactsMetadata } from "./contacts/metadata";
import { fullName as contactsFullName, generateFixtureContacts } from "./contacts/seed";
import { contactsViews } from "./contacts/views";
import { historyMetadata, historyViews } from "./deals/history";
import { dealsHooks, historyHooks } from "./deals/hooks";
import { dealsMetadata } from "./deals/metadata";
import { fullName as dealsFullName, generateFixtureDeals } from "./deals/seed";
import { dealsViews } from "./deals/views";
import { eventsHooks } from "./events/hooks";
import { eventsMetadata } from "./events/metadata";
import { fullName as eventsFullName, generateFixtureEvents } from "./events/seed";
import { eventsViews } from "./events/views";
import { builtInSet } from "./global-sets";
import type { FixtureModuleHooks } from "./hooks";
import { invoicesMetadata } from "./invoices/metadata";
import { generateFixtureInvoices, fullName as invoicesFullName } from "./invoices/seed";
import { invoicesViews } from "./invoices/views";
import { lineItemIgnoredFields, lineItemRules } from "./line-item-rules";
import { madeMetadata, madeViews } from "./made/template";
import { transferCampaignPlacesToMaster } from "./merge-transfer";
import { leadsMetadata } from "./metadata";
import { notesHooks, transferNotesToMaster } from "./notes/hooks";
import { notesMetadata } from "./notes/metadata";
import { generateFixtureNotes } from "./notes/seed";
import { applyOptOutRules } from "./opt-out-rules";
import {
  companiesMetadata,
  companiesViews,
  contactsMetadata as partnerContactsMetadata,
  contactsViews as partnerContactsViews,
  registrationsMetadata,
  registrationsViews,
  withPartnerLinks,
} from "./partners/metadata";
import {
  chained,
  companiesHooks,
  contactName,
  partnerLinkRules,
  registrationsHooks,
} from "./partners/rules";
import {
  generateFixturePartnerContacts,
  generateFixturePartners,
  generateFixtureRegistrations,
} from "./partners/seed";
import { priceBooksMetadata } from "./price-books/metadata";
import { priceBookRules } from "./price-books/rules";
import { generateFixturePriceBooks, fullName as priceBooksFullName } from "./price-books/seed";
import { priceBooksViews } from "./price-books/views";
import { productsMetadata } from "./products/metadata";
import { generateFixtureProducts, fullName as productsFullName } from "./products/seed";
import { productsViews } from "./products/views";
import {
  milestones,
  projectsMetadata,
  projectsViews,
  projectTemplates,
  timeLogs,
} from "./projects/metadata";
import { milestonesHooks, projectsHooks, templatesHooks, timeLogsHooks } from "./projects/rules";
import { generateFixtureMilestones, generateFixtureProjects } from "./projects/seed";
import { purchaseOrdersMetadata } from "./purchase-orders/metadata";
import {
  generateFixturePurchaseOrders,
  fullName as purchaseOrdersFullName,
} from "./purchase-orders/seed";
import { purchaseOrdersViews } from "./purchase-orders/views";
import { quotesMetadata } from "./quotes/metadata";
import { generateFixtureQuotes, fullName as quotesFullName } from "./quotes/seed";
import { quotesViews } from "./quotes/views";
import { salesOrdersMetadata } from "./sales-orders/metadata";
import { generateFixtureSalesOrders, fullName as salesOrdersFullName } from "./sales-orders/seed";
import { orderDemand } from "./sales-orders/stock";
import { salesOrdersViews } from "./sales-orders/views";
import { generateFixtureLeads, fullName as leadsFullName } from "./seed";
import { servicesMetadata, servicesViews } from "./services/metadata";
import { servicesHooks } from "./services/rules";
import { generateFixtureServices, fullName as servicesFullName } from "./services/seed";
import { solutionsMetadata } from "./solutions/metadata";
import { generateFixtureSolutions, fullName as solutionsFullName } from "./solutions/seed";
import { solutionsViews } from "./solutions/views";
import { tasksHooks } from "./tasks/hooks";
import { tasksMetadata } from "./tasks/metadata";
import { generateFixtureTasks, fullName as tasksFullName } from "./tasks/seed";
import { tasksViews } from "./tasks/views";
import { vendorsMetadata } from "./vendors/metadata";
import { generateFixtureVendors, fullName as vendorsFullName } from "./vendors/seed";
import { vendorsViews } from "./vendors/views";
import { leadsViews } from "./views";

export interface FixtureModuleBundle extends FixtureModuleHooks {
  autoNumberField?: string;
  /** Server-computed fields whose client-sent values are dropped instead of rejected. */
  ignoredInputFields?: ReadonlySet<string>;
  readOnly?: boolean;
  /** Related-list records remain available to CRUD, but not discovery surfaces. */
  childModule?: boolean;
  metadata: ModuleMetadata;
  views: readonly ListView[];
  displayNameField: string;
  generateSeed: (now: Date) => RecordData[];
  fullName: (fields: Readonly<Record<string, FieldValue>>) => string;
  managedFields: ReadonlySet<string>;
  searchFields: readonly string[];
  initialNextId: bigint;
  /** Values a new record starts with; they replace what the input sent. */
  createDefaults: (stamp: string, input?: RecordInput) => Record<string, FieldValue>;
}

export const leadsManagedFields = new Set([
  "Full_Name",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  LAST_ACTIVITY_TIME,
  "Converted_Date_Time",
  "Lead_Conversion_Time",
  "Lead_Status_Modified_Time",
]);

const contactsManaged = new Set([
  "Full_Name",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  LAST_ACTIVITY_TIME,
  "id",
]);

const recordManaged = new Set([...contactsManaged].filter((field) => field !== "Full_Name"));

function parentMergeHook(module: string): NonNullable<FixtureModuleHooks["transferMergedRecords"]> {
  return (ids, masterId, ctx) => {
    transferNotesToMaster(module, ids, masterId, ctx);
    if (module === "Contacts") transferContactRolesToMaster("Contact", ids, masterId, ctx);
    if (module === "Deals") transferContactRolesToMaster("Deal", ids, masterId, ctx);
    if (module === "Leads" || module === "Contacts" || module === "Campaigns")
      transferCampaignPlacesToMaster(module, ids, masterId, ctx);
  };
}

type DocumentSource = Pick<FixtureModuleBundle, "metadata" | "views" | "fullName" | "generateSeed">;

/** Quotes, orders and invoices: the same rules around a list of product lines. */
const documentBundle = (
  module: string,
  itemsField: string,
  numberField: string | null,
  base: bigint,
  source: DocumentSource,
): FixtureModuleBundle => ({
  ...source,
  ...(numberField ? { autoNumberField: numberField } : {}),
  ignoredInputFields: lineItemIgnoredFields,
  applyRules: lineItemRules(itemsField, module),
  transferMergedRecords: parentMergeHook(module),
  displayNameField: "Subject",
  managedFields: new Set([...recordManaged, ...(numberField ? [numberField] : [])]),
  searchFields: ["Subject", ...(numberField ? [numberField] : [])],
  initialNextId: base,
  createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
});

/** What belongs to projects without a page of its own. */
const projectRowBundle = (
  source: Pick<FixtureModuleBundle, "metadata" | "views">,
  displayNameField: string,
  initialNextId: bigint,
  hooks: Partial<FixtureModuleBundle>,
): FixtureModuleBundle => ({
  generateSeed: () => [],
  ...hooks,
  ...source,
  childModule: true,
  displayNameField,
  fullName: (fields) => String(fields[displayNameField] ?? ""),
  managedFields: new Set(["id", "Created_By", "Modified_By", "Created_Time", "Modified_Time"]),
  searchFields: [],
  initialNextId,
  createDefaults: (stamp) => ({ Created_Time: stamp, Modified_Time: stamp }),
});

const moduleBundles: Readonly<Record<string, FixtureModuleBundle>> = {
  Products: {
    transferMergedRecords: parentMergeHook("Products"),
    metadata: productsMetadata,
    views: productsViews,
    displayNameField: "Product_Name",
    fullName: productsFullName,
    generateSeed: generateFixtureProducts,
    managedFields: new Set([...contactsManaged].filter((field) => field !== "Full_Name")),
    searchFields: ["Product_Name", "Product_Code"],
    initialNextId: 320000000000000000n,
    createDefaults: (stamp, input) => ({
      Locked__s: false,
      // The two checkboxes a user sets keep what was sent.
      Product_Active: input?.Product_Active ?? true,
      Taxable: input?.Taxable ?? false,
      Created_Time: stamp,
      Modified_Time: stamp,
    }),
  },
  Quotes: documentBundle("Quotes", "Quoted_Items", "Quote_Number", 340000000000000000n, {
    metadata: quotesMetadata,
    views: quotesViews,
    fullName: quotesFullName,
    generateSeed: generateFixtureQuotes,
  }),
  Sales_Orders: {
    ...documentBundle("Sales_Orders", "Ordered_Items", "SO_Number", 395000000000000000n, {
      metadata: salesOrdersMetadata,
      views: salesOrdersViews,
      fullName: salesOrdersFullName,
      generateSeed: generateFixtureSalesOrders,
    }),
    afterWrite: orderDemand,
  },
  // The number of a purchase order is typed by the user.
  Purchase_Orders: {
    ...documentBundle("Purchase_Orders", "Purchase_Items", null, 415000000000000000n, {
      metadata: purchaseOrdersMetadata,
      views: purchaseOrdersViews,
      fullName: purchaseOrdersFullName,
      generateSeed: generateFixturePurchaseOrders,
    }),
    searchFields: ["Subject", "PO_Number"],
  },
  Invoices: documentBundle("Invoices", "Invoiced_Items", "Invoice_Number", 360000000000000000n, {
    metadata: invoicesMetadata,
    views: invoicesViews,
    fullName: invoicesFullName,
    generateSeed: generateFixtureInvoices,
  }),
  Vendors: {
    transferMergedRecords: parentMergeHook("Vendors"),
    metadata: vendorsMetadata,
    views: vendorsViews,
    displayNameField: "Vendor_Name",
    fullName: vendorsFullName,
    generateSeed: generateFixtureVendors,
    managedFields: recordManaged,
    searchFields: ["Vendor_Name", "Email", "Phone", "Website"],
    initialNextId: 375000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Price_Books: {
    applyRules: priceBookRules,
    transferMergedRecords: parentMergeHook("Price_Books"),
    metadata: priceBooksMetadata,
    views: priceBooksViews,
    displayNameField: "Price_Book_Name",
    fullName: priceBooksFullName,
    generateSeed: generateFixturePriceBooks,
    managedFields: recordManaged,
    searchFields: ["Price_Book_Name"],
    initialNextId: 385000000000000000n,
    createDefaults: (stamp, input) => ({
      Locked__s: false,
      Active: input?.Active ?? true,
      Created_Time: stamp,
      Modified_Time: stamp,
    }),
  },
  Services__s: {
    ...servicesHooks,
    transferMergedRecords: parentMergeHook("Services__s"),
    metadata: servicesMetadata,
    views: servicesViews,
    displayNameField: "Service_Name",
    fullName: servicesFullName,
    generateSeed: generateFixtureServices,
    managedFields: recordManaged,
    searchFields: ["Service_Name", "Description"],
    initialNextId: 421000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Appointments__s: {
    ...appointmentsHooks,
    transferMergedRecords: parentMergeHook("Appointments__s"),
    metadata: appointmentsMetadata,
    views: appointmentsViews,
    displayNameField: "Appointment_Name",
    fullName: appointmentsFullName,
    generateSeed: generateFixtureAppointments,
    managedFields: recordManaged,
    searchFields: ["Appointment_Name", "Additional_Information"],
    initialNextId: 431000000000000000n,
    createDefaults: (stamp) => ({
      Locked__s: false,
      Rescheduled_Count: 0,
      Reschedule_History: [],
      Created_Time: stamp,
      Modified_Time: stamp,
    }),
  },
  Partner_Companies: {
    ...companiesHooks,
    transferMergedRecords: parentMergeHook("Partner_Companies"),
    metadata: companiesMetadata,
    views: companiesViews,
    displayNameField: "Partner_Company_Name",
    fullName: (fields) => String(fields.Partner_Company_Name ?? ""),
    generateSeed: generateFixturePartners,
    managedFields: recordManaged,
    searchFields: ["Partner_Company_Name", "Email", "Phone", "Website"],
    initialNextId: 481000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Partner_Contacts: {
    transferMergedRecords: parentMergeHook("Partner_Contacts"),
    metadata: partnerContactsMetadata,
    views: partnerContactsViews,
    displayNameField: "Full_Name",
    fullName: contactName,
    generateSeed: generateFixturePartnerContacts,
    managedFields: contactsManaged,
    searchFields: ["Full_Name", "Email", "Phone"],
    initialNextId: 491000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Deal_Registrations: {
    ...registrationsHooks,
    transferMergedRecords: parentMergeHook("Deal_Registrations"),
    metadata: registrationsMetadata,
    views: registrationsViews,
    displayNameField: "Registration_Name",
    fullName: (fields) => String(fields.Registration_Name ?? ""),
    generateSeed: generateFixtureRegistrations,
    managedFields: new Set([...recordManaged, ...REGISTRATION_DECISION_FIELDS]),
    searchFields: ["Registration_Name", "Customer_Company", "Email"],
    initialNextId: 496000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Projects: {
    ...projectsHooks,
    transferMergedRecords: parentMergeHook("Projects"),
    metadata: projectsMetadata,
    views: projectsViews,
    displayNameField: "Project_Name",
    fullName: (fields) => String(fields.Project_Name ?? ""),
    generateSeed: generateFixtureProjects,
    managedFields: recordManaged,
    searchFields: ["Project_Name", "Description"],
    initialNextId: 441000000000000000n,
    createDefaults: (stamp, input) => ({
      Locked__s: false,
      Status: input?.Status ?? "Planned",
      Progress: 0,
      Logged_Hours: 0,
      Billable_Hours: 0,
      Created_Time: stamp,
      Modified_Time: stamp,
    }),
  },
  Project_Milestones: projectRowBundle(milestones, "Milestone_Name", 451000000000000000n, {
    ...milestonesHooks,
    generateSeed: generateFixtureMilestones,
  }),
  Project_Time_Logs: projectRowBundle(timeLogs, "id", 461000000000000000n, timeLogsHooks),
  Project_Templates: projectRowBundle(
    projectTemplates,
    "Template_Name",
    471000000000000000n,
    templatesHooks,
  ),
  Solutions: {
    applyRules: applyCommentRules,
    autoNumberField: "Solution_Number",
    transferMergedRecords: parentMergeHook("Solutions"),
    metadata: solutionsMetadata,
    views: solutionsViews,
    displayNameField: "Solution_Title",
    fullName: solutionsFullName,
    generateSeed: generateFixtureSolutions,
    managedFields: new Set(
      [...contactsManaged].filter((field) => field !== "Full_Name").concat("Solution_Number"),
    ),
    searchFields: ["Solution_Title", "Solution_Number"],
    initialNextId: 280000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },

  Cases: {
    applyRules: applyCommentRules,
    autoNumberField: "Case_Number",
    transferMergedRecords: parentMergeHook("Cases"),
    metadata: casesMetadata,
    views: casesViews,
    displayNameField: "Subject",
    fullName: casesFullName,
    generateSeed: generateFixtureCases,
    managedFields: new Set(
      [...contactsManaged].filter((field) => field !== "Full_Name").concat("Case_Number"),
    ),
    searchFields: ["Subject", "Case_Number"],
    initialNextId: 260000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },

  Campaigns: {
    ...campaignsHooks,
    transferMergedRecords: parentMergeHook("Campaigns"),
    metadata: campaignsMetadata,
    views: campaignsViews,
    displayNameField: "Campaign_Name",
    generateSeed: (now) => generateFixtureCampaigns(68, now),
    fullName: campaignsFullName,
    managedFields: new Set([
      "id",
      "Created_By",
      "Modified_By",
      "Created_Time",
      "Modified_Time",
      LAST_ACTIVITY_TIME,
    ]),
    searchFields: ["Campaign_Name", "Description"],
    initialNextId: 220000000000000000n,
    createDefaults: (stamp) => ({ Created_Time: stamp, Modified_Time: stamp }),
  },
  Campaign_Members: {
    ...campaignMembersHooks,
    childModule: true,
    metadata: campaignMembersMetadata,
    views: [
      {
        id: "all-campaign-members",
        name: "All Campaign Members",
        systemDefined: true,
        isDefault: true,
        columns: ["Campaign", "Lead", "Contact", "Member_Status"],
        criteria: null,
        sort: null,
      },
    ],
    displayNameField: "id",
    generateSeed: generateFixtureCampaignMembers,
    fullName: (fields) => String(fields.id),
    managedFields: new Set(["id", "Created_By", "Modified_By", "Created_Time", "Modified_Time"]),
    searchFields: [],
    initialNextId: 240000000000000000n,
    createDefaults: (stamp) => ({ Created_Time: stamp, Modified_Time: stamp }),
  },
  Attachments: {
    ...attachmentsHooks,
    childModule: true,
    metadata: attachmentsMetadata,
    views: [
      {
        id: "all-attachments",
        name: "All Attachments",
        systemDefined: true,
        isDefault: true,
        columns: ["File_Name", "Size", "Parent_Id"],
        criteria: null,
        sort: null,
      },
    ],
    displayNameField: "File_Name",
    generateSeed: generateFixtureAttachments,
    fullName: (fields) => String(fields.File_Name ?? ""),
    managedFields: new Set(["Created_By", "Modified_By", "Created_Time", "Modified_Time", "id"]),
    searchFields: ["File_Name"],
    initialNextId: 190000000000000000n,
    createDefaults: (stamp) => ({ Created_Time: stamp, Modified_Time: stamp }),
  },
  Notes: {
    ...notesHooks,
    childModule: true,
    metadata: notesMetadata,
    views: [
      {
        id: "all-notes",
        name: "All Notes",
        systemDefined: true,
        isDefault: true,
        columns: ["Note_Title", "Note_Content", "Parent_Id"],
        criteria: null,
        sort: null,
      },
    ],
    displayNameField: "id",
    fullName: (fields) => String(fields.id),
    generateSeed: (now) => generateFixtureNotes(68, now),
    managedFields: new Set(["id", "Created_By", "Modified_By", "Created_Time", "Modified_Time"]),
    searchFields: [],
    initialNextId: 180000000000001000n,
    createDefaults: (stamp) => ({ Created_Time: stamp, Modified_Time: stamp }),
  },
  Contact_Roles: {
    ...contactRolesHooks,
    childModule: true,
    metadata: contactRolesMetadata,
    views: [
      {
        id: "all-contact-roles",
        name: "All Contact Roles",
        systemDefined: true,
        isDefault: true,
        columns: ["Deal", "Contact", "Contact_Role"],
        criteria: null,
        sort: null,
      },
    ],
    displayNameField: "id",
    fullName: (fields) => String(fields.id),
    generateSeed: (now) =>
      generateFixtureContactRoles(
        generateFixtureDeals(68, now),
        generateFixtureContacts(68, now),
        now,
      ),
    managedFields: new Set(["id", "Created_By", "Modified_By", "Created_Time", "Modified_Time"]),
    searchFields: [],
    initialNextId: contactRolesIdBase + 1000n,
    createDefaults: (stamp) => ({ Created_Time: stamp, Modified_Time: stamp }),
  },
  Events: {
    ...eventsHooks,
    metadata: eventsMetadata,
    views: eventsViews,
    displayNameField: "Event_Title",
    generateSeed: (now) => generateFixtureEvents(68, now),
    fullName: eventsFullName,
    managedFields: new Set([...contactsManaged].filter((field) => field !== "Full_Name")),
    searchFields: ["Event_Title", "Description", "Venue"],
    initialNextId: 140000000000000000n,
    createDefaults: (stamp) => ({ Created_Time: stamp, Modified_Time: stamp }),
  },
  Calls: {
    ...callsHooks,
    metadata: callsMetadata,
    views: callsViews,
    displayNameField: "Subject",
    generateSeed: (now) => generateFixtureCalls(68, now),
    fullName: callsFullName,
    managedFields: new Set([...contactsManaged].filter((field) => field !== "Full_Name")),
    searchFields: ["Subject", "Description"],
    initialNextId: 160000000000000000n,
    createDefaults: (stamp) => ({ CTI_Entry: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Tasks: {
    ...tasksHooks,
    metadata: tasksMetadata,
    views: tasksViews,
    displayNameField: "Subject",
    generateSeed: (now) => generateFixtureTasks(68, now),
    fullName: tasksFullName,
    managedFields: new Set([...contactsManaged].filter((field) => field !== "Full_Name")),
    searchFields: ["Subject", "Description"],
    initialNextId: 120000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Leads: {
    transferMergedRecords: parentMergeHook("Leads"),
    applyRules: chained(applyOptOutRules, partnerLinkRules),
    metadata: withPartnerLinks(leadsMetadata),
    views: leadsViews,
    displayNameField: "Full_Name",
    generateSeed: (now) => generateFixtureLeads(68, now),
    fullName: leadsFullName,
    managedFields: leadsManagedFields,
    searchFields: ["Full_Name", "Company", "Email", "Phone"],
    initialNextId: 200000000000000000n,
    createDefaults: (stamp) => ({
      Converted__s: false,
      Locked__s: false,
      Created_Time: stamp,
      Modified_Time: stamp,
    }),
  },
  Accounts: {
    transferMergedRecords: parentMergeHook("Accounts"),
    applyRules: partnerLinkRules,
    metadata: withPartnerLinks(accountsMetadata),
    views: accountsViews,
    displayNameField: "Account_Name",
    generateSeed: (now) => generateFixtureAccounts(68, now),
    fullName: accountsFullName,
    managedFields: new Set([...contactsManaged].filter((field) => field !== "Full_Name")),
    searchFields: ["Account_Name", "Phone", "Website", "Account_Site"],
    initialNextId: 600000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  DealHistory: {
    ...historyHooks,
    readOnly: true,
    metadata: historyMetadata,
    views: historyViews,
    displayNameField: "id",
    generateSeed: () => [],
    fullName: (fields) => String(fields.id),
    managedFields: new Set(),
    searchFields: ["Stage"],
    initialNextId: 900000000000000000n,
    createDefaults: () => ({}),
  },
  Deals: {
    ...dealsHooks,
    transferMergedRecords: parentMergeHook("Deals"),
    applyRules: chained(dealsHooks.applyRules, partnerLinkRules),
    metadata: withPartnerLinks(dealsMetadata),
    views: dealsViews,
    displayNameField: "Deal_Name",
    generateSeed: (now) => generateFixtureDeals(68, now),
    fullName: dealsFullName,
    managedFields: new Set([...contactsManaged].filter((field) => field !== "Full_Name")),
    searchFields: ["Deal_Name", "Next_Step", "Description"],
    initialNextId: 800000000000000000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  },
  Contacts: {
    applyRules: applyOptOutRules,
    transferMergedRecords: parentMergeHook("Contacts"),
    metadata: contactsMetadata,
    views: contactsViews,
    displayNameField: "Full_Name",
    generateSeed: (now) => generateFixtureContacts(68, now),
    fullName: contactsFullName,
    managedFields: contactsManaged,
    searchFields: ["Full_Name", "Email", "Phone", "Mobile", "Title"],
    initialNextId: 400000000000000000n,
    createDefaults: (stamp) => ({
      Locked__s: false,
      Created_Time: stamp,
      Modified_Time: stamp,
    }),
  },
};

/** Tags and comments are lists; tag support follows metadata, including modules added later. */
function withTagSupport(bundle: FixtureModuleBundle): FixtureModuleBundle {
  if (!bundle.metadata.fields.some((field) => field.apiName === "Tag")) return bundle;
  return {
    ...bundle,
    metadata: {
      ...bundle.metadata,
      fields: bundle.metadata.fields.map((field) =>
        field.apiName === "Tag" || field.apiName === "Comments"
          ? { ...field, acceptsJsonArray: true }
          : field,
      ),
    },
  };
}

/** Names the global set of the fields that share the countries and the states. */
function withSharedLists(bundle: FixtureModuleBundle): FixtureModuleBundle {
  const fields = bundle.metadata.fields.map((field) => {
    const globalSet = builtInSet(field);
    return globalSet ? { ...field, globalSet } : field;
  });
  return { ...bundle, metadata: { ...bundle.metadata, fields } };
}

/** The modules defined in code. Which modules an organization has is a question for its store. */
export const fixtureModules: Readonly<Record<string, FixtureModuleBundle>> = Object.fromEntries(
  Object.entries(moduleBundles).map(([module, bundle]) => [
    module,
    withSharedLists(withTagSupport(bundle)),
  ]),
);

const madeBundles = new Map<string, FixtureModuleBundle>();
/** One template for every made module (ADR 0025); nothing in it belongs to an organization. */
export function madeBundle(module: string): FixtureModuleBundle {
  const known = madeBundles.get(module);
  if (known) return known;
  const bundle = withTagSupport({
    transferMergedRecords: parentMergeHook(module),
    metadata: madeMetadata(module),
    views: madeViews(module),
    displayNameField: MADE_NAME_FIELD,
    generateSeed: () => [],
    fullName: (fields) => String(fields[MADE_NAME_FIELD] ?? ""),
    managedFields: recordManaged,
    searchFields: [MADE_NAME_FIELD, "Email"],
    initialNextId: 550_000_000_000_000_000n + BigInt(madeModuleNumber(module)) * 1_000_000_000_000n,
    createDefaults: (stamp) => ({ Locked__s: false, Created_Time: stamp, Modified_Time: stamp }),
  });
  madeBundles.set(module, bundle);
  return bundle;
}

export const supportedModules = Object.keys(fixtureModules).filter(
  (name) => !fixtureModules[name]?.childModule,
);
