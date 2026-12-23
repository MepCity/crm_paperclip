import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { BILLING_SHIPPING_FORM_RULES } from "../accounts/accounts-form-rules";
import { salesOrderFills } from "../inventory/autofill";
import { convertCommands } from "../inventory/convert-command";
import {
  documentCommands,
  INVENTORY_OMITTED_FIELDS,
  inventoryScreenDefinition,
} from "../inventory/definition";
import {
  activityLists,
  attachmentsList,
  connectedRecordsList,
  notesList,
  relatedRecordsList,
} from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";

/** Built on first use: the shared cards import the registry, which imports this file. */
export const salesOrdersScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    apiName: "Sales_Orders",
    navigation: { id: "sales-orders", icon: Icons.shoppingCart },
    title: { field: "Subject", label: english.metadata.fields.Subject },
    searchColumns: ["Subject", "SO_Number", "Status", "Owner"],
    sortFieldLabels: [
      "Account Name",
      "Contact Name",
      "Created Time",
      "Deal Name",
      "Due Date",
      "Grand Total",
      "Modified Time",
      "SO Number",
      "Sales Order Owner",
      "Status",
      "Subject",
    ],
    massActions: false,
    empty: english.commerce.salesOrders,
    form: {
      currencies: ["Sales_Commission", "Excise_Duty"],
      fallbackColumns: {
        "Sales Order Information": [
          [
            "Owner",
            "Subject",
            "Customer_No",
            "Quote_Name",
            "Pending",
            "Carrier",
            "Sales_Commission",
            "Account_Name",
          ],
          ["Deal_Name", "Purchase_Order", "Due_Date", "Contact_Name", "Excise_Duty", "Status"],
        ],
      },
      ...BILLING_SHIPPING_FORM_RULES,
      ...salesOrderFills,
      omitted: INVENTORY_OMITTED_FIELDS,
      defaultValues: { Status: "Created", Carrier: "FedEX" },
    },
    businessCard: ["SO_Number", "Status", "Due_Date", "Owner", "Pending"],
    headerCommands: (record, actions) => [
      ...convertCommands("Sales_Orders", record, actions),
      ...documentCommands(actions),
    ],
    relatedLists: [
      notesList("Sales_Orders"),
      connectedRecordsList("Sales_Orders", 1.2),
      attachmentsList("Sales_Orders", 2),
      relatedRecordsList("Invoices", "Sales_Order", 3),
      ...activityLists("Sales_Orders", 4),
    ],
  });
