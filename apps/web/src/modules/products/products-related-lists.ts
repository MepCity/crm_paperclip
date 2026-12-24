import { createElement } from "react";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { RelatedInvoicesCardBody } from "@/components/records/detail/related-invoices-card-body";
import { RelatedQuotesCardBody } from "@/components/records/detail/related-quotes-card-body";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { relatedRecordsList } from "../inventory/related-lists";
import { linkedRecordsList } from "../linked-records-list";
import { notesCardBody, openNotesComposer } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import type {
  RelatedListActivityColumnDefinition,
  RelatedListDefinition,
  RelatedListRailChromeDefinition,
} from "../types";

export const productsRelatedListRail: RelatedListRailChromeDefinition = {
  organizeAriaLabel: "Organize Products Details",
  linksGroup: {
    title: english.metadata.relatedLists.links,
    addLink: { id: "add-link", label: english.metadata.relatedLists.addLink, moduleKey: "M11" },
  },
};

function activityColumns(
  prefix: "open" | "closed",
): readonly RelatedListActivityColumnDefinition[] {
  const word = prefix === "open" ? "Open" : "Closed";
  return [
    {
      id: `${prefix}-tasks`,
      title: `${word} Tasks`,
      count: 0,
      emptyText: english.records.chrome.noRecords,
      icon: Icons.check,
    },
    {
      id: `${prefix}-meetings`,
      title: `${word} Meetings`,
      count: 0,
      emptyText: english.records.chrome.noRecords,
      icon: Icons.calendar,
    },
  ];
}

function viewControls(suffix: "open" | "closed") {
  return [
    {
      id: `column-view-${suffix}`,
      label: english.records.chrome.columnView,
      type: "select",
      moduleKey: "M5",
    },
    {
      id: `table-plus-${suffix}`,
      label: english.work.labels.customize,
      type: "icon-button",
      moduleKey: "M11",
      icon: Icons.tablePlus,
    },
    {
      id: `expand-${suffix}`,
      label: english.work.labels.expand,
      type: "icon-button",
      moduleKey: "M5",
      icon: Icons.diagonalExpand,
    },
  ] as const;
}

export const productsRelatedLists: readonly RelatedListDefinition[] = [
  {
    id: "connected-records",
    renderCard: connectedRecordsCard("Products"),
    title: english.metadata.relatedLists.connectedRecords,
    moduleKey: "P3",
    order: 1,
    targetId: "related-list-connected-records",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "notes",
    renderBody: notesCardBody("Products"),
    title: english.metadata.relatedLists.notes,
    moduleKey: "M2",
    order: 2,
    targetId: "related-list-notes",
    railAction: { id: "notes-add", label: english.common.actions.add, onAction: openNotesComposer },
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "attachments",
    renderCard: attachmentsCard("Products"),
    title: english.metadata.relatedLists.attachments,
    moduleKey: "M8",
    order: 3,
    targetId: "related-list-attachments",
    upperControls: [
      { id: "attach", label: english.records.attachments.attach, type: "split-button" },
    ],
    emptyStateText: english.records.chrome.noAttachment,
  },
  linkedRecordsList("Products", "Price_Books", 4),
  {
    id: "open-activities",
    renderBody: parentActivitiesBody("Products", "open"),
    title: english.metadata.relatedLists.openActivities,
    moduleKey: "M5",
    order: 7,
    targetId: "related-list-open-activities",
    upperControls: [
      {
        id: "add-new",
        label: english.records.chrome.addNew,
        type: "split-button",
        moduleKey: "M5",
      },
      ...viewControls("open"),
    ],
    activityColumns: activityColumns("open"),
  },
  {
    id: "closed-activities",
    renderBody: parentActivitiesBody("Products", "closed"),
    title: english.metadata.relatedLists.closedActivities,
    moduleKey: "M5",
    order: 11,
    targetId: "related-list-closed-activities",
    upperControls: [...viewControls("closed")],
    activityColumns: activityColumns("closed"),
  },
  {
    id: "cases",
    renderBody: ({ record, recordPath }) =>
      record
        ? createElement(RelatedCasesCardBody, {
            managerRecord: record,
            filterField: "Product_Name",
            caseRecordPath: (id) => recordPath("Cases", id),
          })
        : undefined,
    title: english.metadata.relatedLists.cases,
    moduleKey: "M2",
    order: 12,
    targetId: "related-list-cases",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "solutions",
    renderBody: ({ record, recordPath }) =>
      record
        ? createElement(RelatedCasesCardBody, {
            module: "Solutions",
            columns: ["Solution_Title", "Solution_Number", "Status", "Owner"],
            titleField: "Solution_Title",
            managerRecord: record,
            filterField: "Product_Name",
            caseRecordPath: (id) => recordPath("Solutions", id),
          })
        : undefined,
    title: english.metadata.relatedLists.solutions,
    moduleKey: "M2",
    order: 13,
    targetId: "related-list-solutions",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "quotes",
    renderBody: ({ record, recordPath }) =>
      record
        ? createElement(RelatedQuotesCardBody, {
            managerRecord: record,
            quoteRecordPath: (id) => recordPath("Quotes", id),
          })
        : undefined,
    title: english.metadata.relatedLists.quotes,
    moduleKey: "P2",
    order: 14,
    targetId: "related-list-quotes",
    emptyStateText: english.records.chrome.noRecords,
  },
  relatedRecordsList("Sales_Orders", "Ordered_Items.Product_Name", 14.5),
  {
    id: "invoices",
    renderBody: ({ record, recordPath }) =>
      record
        ? createElement(RelatedInvoicesCardBody, {
            managerRecord: record,
            invoiceRecordPath: (id) => recordPath("Invoices", id),
          })
        : undefined,
    title: english.metadata.relatedLists.invoices,
    moduleKey: "P2",
    order: 15,
    targetId: "related-list-invoices",
    emptyStateText: english.records.chrome.noRecords,
  },
  ...(["Contacts", "Leads", "Deals", "Accounts"] as const).map((module, index) =>
    linkedRecordsList("Products", module, 16 + index),
  ),
];
