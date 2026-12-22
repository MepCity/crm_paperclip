import type { ModuleApiName, RecordData } from "@crm/core/records";
import { createElement } from "react";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { english } from "@/i18n/catalogs";
import { moduleCreatePath } from "@/lib/crm-paths";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import { attachmentsCard } from "../attachments-card";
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
  Products: ["Product_Name", "Product_Code", "Unit_Price", "Product_Active", "Owner"],
} as const satisfies Partial<Record<string, readonly string[]>>;
type ListedModule = keyof typeof RELATED_COLUMNS;

const TITLES: Record<ListedModule, string> = {
  Sales_Orders: lists.salesOrders,
  Purchase_Orders: lists.purchaseOrders,
  Invoices: lists.invoices,
  Contacts: lists.contacts,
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
  const id = related.toLowerCase().replace("_", "-");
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

/** The new record names the open one, and takes over what both have in common. */
export function openRelatedCreate(
  orgSlug: string,
  module: ModuleApiName,
  fields: RecordData["fields"],
  navigate: (path: string) => void,
): void {
  writeRecordCreatePrefill(orgSlug, { module, fields });
  navigate(moduleCreatePath(orgSlug, module));
}

export const inventoryRail = (singular: string): RelatedListRailChromeDefinition => ({
  organizeAriaLabel: `Organize ${singular} Details`,
  linksGroup: {
    title: lists.links,
    addLink: { id: "add-link", label: lists.addLink, moduleKey: "M11" },
  },
});

type InventoryModule = "Sales_Orders" | "Purchase_Orders" | "Vendors" | "Price_Books";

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

/** Open activities, closed activities and e-mails, as on Quotes and Invoices. */
export const activityLists = (
  module: Exclude<InventoryModule, "Price_Books">,
  order: number,
): RelatedListDefinition[] => [
  {
    id: "open-activities",
    renderBody: parentActivitiesBody(module, "open"),
    title: lists.openActivities,
    moduleKey: "M5",
    order,
    targetId: "related-list-open-activities",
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
  {
    id: "emails",
    title: lists.emails,
    moduleKey: "M10",
    order: order + 2,
    targetId: "related-list-emails",
    emptyStateText: noRecords,
  },
];
