import { zonedDay } from "@crm/core/format";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { BILLING_SHIPPING_FORM_RULES } from "../accounts/accounts-form-rules";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import {
  activityLists,
  attachmentsList,
  connectedRecordsList,
  notesList,
} from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";
import { purchaseOrdersListConfig } from "./list-config";

/** Built on first use. */
export const purchaseOrdersScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    list: purchaseOrdersListConfig,
    navigation: { id: "purchase-orders", icon: Icons.clipboardList },
    searchColumns: ["Subject", "PO_Number", "Status", "Owner"],
    empty: english.commerce.purchaseOrders,
    form: {
      currencies: ["Sales_Commission", "Excise_Duty"],
      fallbackColumns: {
        "Purchase Order Information": [
          [
            "Owner",
            "Subject",
            "Requisition_No",
            "Contact_Name",
            "Due_Date",
            "Excise_Duty",
            "Status",
          ],
          ["PO_Number", "Vendor_Name", "Tracking_Number", "PO_Date", "Carrier", "Sales_Commission"],
        ],
      },
      ...BILLING_SHIPPING_FORM_RULES,
      omitted: INVENTORY_OMITTED_FIELDS,
      defaultValues: (_metadata, { timeZone, now = new Date() }) => ({
        Status: "Created",
        Carrier: "FedEX",
        PO_Date: zonedDay(now, timeZone),
      }),
    },
    businessCard: ["PO_Number", "Status", "Due_Date", "Owner", "Vendor_Name"],
    relatedLists: [
      notesList("Purchase_Orders"),
      connectedRecordsList("Purchase_Orders", 1.2),
      attachmentsList("Purchase_Orders", 2),
      ...activityLists("Purchase_Orders", 3),
    ],
  });
