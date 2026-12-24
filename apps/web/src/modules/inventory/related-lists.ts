import type { MadeModuleName } from "@crm/core/records/made-modules";
import { createElement } from "react";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { emailsCard } from "../emails/record-card";
import { notesCardBody, openNotesComposer } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import type {
  RelatedListBodyContext,
  RelatedListDefinition,
  RelatedListRailChromeDefinition,
} from "../types";

const lists = english.metadata.relatedLists;
const noRecords = english.records.chrome.noRecords;

/** Columns of the card that lists records of a module, and the column that opens the record. */
const RELATED_COLUMNS = {
  Sales_Orders: ["Subject", "Status", "Due_Date", "Grand_Total", "Owner"],
  Purchase_Orders: ["Subject", "PO_Number", "Status", "Due_Date", "Grand_Total", "Owner"],
  Invoices: ["Subject", "Status", "Invoice_Date", "Grand_Total", "Owner"],
  Contacts: ["Full_Name", "Email", "Phone", "Owner"],
  Accounts: ["Account_Name", "Phone", "Website", "Owner"],
  Deals: ["Deal_Name", "Amount", "Stage", "Closing_Date", "Owner"],
  Leads: ["Full_Name", "Company", "Email", "Lead_Status", "Owner"],
  Partner_Contacts: ["Full_Name", "Email", "Phone", "Title", "Owner"],
  Deal_Registrations: ["Registration_Name", "Customer_Company", "Status", "Amount", "Owner"],
  Projects: ["Project_Name", "Status", "Progress", "Start_Date", "End_Date", "Owner"],
  Products: ["Product_Name", "Product_Code", "Unit_Price", "Product_Active", "Owner"],
} as const satisfies Partial<Record<string, readonly string[]>>;
type ListedModule = keyof typeof RELATED_COLUMNS;

const TITLES: Record<ListedModule, string> = {
  Sales_Orders: lists.salesOrders,
  Purchase_Orders: lists.purchaseOrders,
  Invoices: lists.invoices,
  Contacts: lists.contacts,
  Accounts: lists.accounts,
  Deals: lists.deals,
  Leads: lists.leads,
  Partner_Contacts: lists.partnerContacts,
  Deal_Registrations: lists.dealRegistrations,
  Projects: lists.projects,
  Products: lists.products,
};

/** Body of a card listing the records of `related` whose `link` field names the open record. */
export function relatedRecordsBody(
  related: ListedModule,
  link: string,
): (context: RelatedListBodyContext) => React.ReactNode {
  return ({ record, recordPath }) =>
    record
      ? createElement(RelatedCasesCardBody, {
          module: related,
          columns: RELATED_COLUMNS[related],
          titleField: RELATED_COLUMNS[related][0],
          managerRecord: record,
          filterField: link,
          caseRecordPath: (id) => recordPath(related, id),
        })
      : null;
}

/** A card listing the records of `related` whose `link` field names the open record. */
export function relatedRecordsList(
  related: ListedModule,
  link: string,
  order: number,
): RelatedListDefinition {
  const id = related.toLowerCase().replaceAll("_", "-");
  return {
    id,
    // Read on use: the card imports the module registry, and with it definitions that call this
    // function before the constants of this file exist.
    get title() {
      return TITLES[related];
    },
    moduleKey: "P2",
    order,
    targetId: `related-list-${id}`,
    renderBody: relatedRecordsBody(related, link),
    get emptyStateText() {
      return noRecords;
    },
  };
}

export const inventoryRail = (singular: string): RelatedListRailChromeDefinition => ({
  organizeAriaLabel: `Organize ${singular} Details`,
  linksGroup: {
    title: lists.links,
    addLink: { id: "add-link", label: lists.addLink, moduleKey: "M11" },
  },
});

type InventoryModule =
  | "Sales_Orders"
  | "Purchase_Orders"
  | "Vendors"
  | "Price_Books"
  | "Services__s"
  | "Appointments__s"
  | "Partner_Companies"
  | "Partner_Contacts"
  | "Deal_Registrations"
  | "Projects"
  | MadeModuleName;

export const notesList = (module: InventoryModule): RelatedListDefinition => ({
  id: "notes",
  renderBody: notesCardBody(module),
  railAction: { id: "notes-add", label: english.common.actions.add, onAction: openNotesComposer },
  title: lists.notes,
  moduleKey: "M2",
  order: 1,
  targetId: "related-list-notes",
  emptyStateText: noRecords,
});

export const attachmentsList = (module: InventoryModule, order: number): RelatedListDefinition => ({
  id: "attachments",
  renderCard: attachmentsCard(module),
  title: lists.attachments,
  moduleKey: "M8",
  order,
  targetId: "related-list-attachments",
  upperControls: [
    { id: "attach", label: english.records.attachments.attach, type: "split-button" },
  ],
  emptyStateText: english.records.chrome.noAttachment,
});

export const connectedRecordsList = (
  module: "Sales_Orders" | "Purchase_Orders" | "Vendors",
  order: number,
): RelatedListDefinition => ({
  id: "connected-records",
  renderCard: connectedRecordsCard(module),
  title: lists.connectedRecords,
  moduleKey: "P3",
  order,
  targetId: "related-list-connected-records",
  emptyStateText: noRecords,
});

/** Modules here whose records mail can belong to; the others have no e-mail list. */
const WITH_MAIL = ["Sales_Orders", "Purchase_Orders", "Vendors"] as const;
const withMail = (module: string) => WITH_MAIL.find((known) => known === module);

/** Open and closed activities, and e-mails where records can have them. */
export const activityLists = (
  module: Exclude<
    InventoryModule,
    "Price_Books" | "Services__s" | "Appointments__s" | "Partner_Contacts" | "Deal_Registrations"
  >,
  order: number,
  mail = withMail(module),
): RelatedListDefinition[] => [
  {
    id: "open-activities",
    renderBody: parentActivitiesBody(module, "open"),
    title: lists.openActivities,
    moduleKey: "M5",
    order,
    targetId: "related-list-open-activities",
    upperControls: [{ id: "add-new", label: english.records.chrome.addNew, type: "split-button" }],
    emptyStateText: noRecords,
  },
  {
    id: "closed-activities",
    renderBody: parentActivitiesBody(module, "closed"),
    title: lists.closedActivities,
    moduleKey: "M5",
    order: order + 1,
    targetId: "related-list-closed-activities",
    emptyStateText: noRecords,
  },
  ...(mail
    ? [
        {
          id: "emails",
          renderCard: emailsCard(mail),
          title: lists.emails,
          moduleKey: "M10" as const,
          order: order + 2,
          targetId: "related-list-emails",
          emptyStateText: noRecords,
        },
      ]
    : []),
];
