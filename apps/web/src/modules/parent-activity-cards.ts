import type { MadeModuleName } from "@crm/core/records/made-modules";
import { createElement } from "react";
import { ParentActivitiesCardBody } from "@/components/records/detail/parent-activities-card-body";
import type { RelatedListDefinition } from "./types";

/** Body renderer for the Open / Closed Activities cards of a parent record's detail page. */
export function parentActivitiesBody(
  parentModule:
    | "Leads"
    | "Contacts"
    | "Accounts"
    | "Deals"
    | "Campaigns"
    | "Cases"
    | "Products"
    | "Quotes"
    | "Invoices"
    | "Sales_Orders"
    | "Purchase_Orders"
    | "Vendors"
    | "Partner_Companies"
    | "Projects"
    | MadeModuleName,
  variant: "open" | "closed",
): NonNullable<RelatedListDefinition["renderBody"]> {
  return ({ record, recordPath }) =>
    record
      ? createElement(ParentActivitiesCardBody, {
          parentModule,
          parentRecord: record,
          variant,
          recordPath,
        })
      : undefined;
}
