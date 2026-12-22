import { zonedDay } from "@crm/core/format";
import type { FieldValue, ModuleMetadata } from "@crm/core/records";
import type { FormDefaultsContext, FormRules } from "@/components/records/form/form-model";
import { BILLING_SHIPPING_FORM_RULES } from "@/modules/accounts/accounts-form-rules";

export const INVOICES_FORM_CREATE_TITLE = "Create Invoice";
export const INVOICES_FORM_EDIT_TITLE = "Edit Invoice";
export const INVOICES_DELETE_CONFIRM_TITLE = "Delete Invoice";
export const INVOICES_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Invoice?";

/** System fields and autonumber excluded from inline edit. */
export const INVOICES_FORM_SYSTEM_FIELDS = [
  "Invoice_Number",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  "id",
  "Last_Activity_Time",
  "Locked__s",
  "Sub_Total",
  "Grand_Total",
] as const;

/** System and calculated fields omitted from the create and edit forms. */
export const INVOICES_FORM_OMITTED_FIELDS = [
  "Invoice_Number",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  "id",
  "Last_Activity_Time",
  "Locked__s",
  "Connected_To__s",
  "Sales_Order",
  "Tag",
  "nearby_distance__s",
  "Discount_Percentage",
  "Header_Tax",
] as const;

/** Spec field order for Invoice Information (research/specs/invoices.md section 2); Sales Order is
 * hidden. */
export const INVOICES_FORM_INFORMATION_COLUMNS = [
  ["Owner", "Subject", "Invoice_Date", "Due_Date", "Purchase_Order"],
  ["Excise_Duty", "Sales_Commission", "Status", "Account_Name", "Contact_Name", "Deal_Name__s"],
] as const;

export function buildInvoicesFormDefaults(
  _metadata: ModuleMetadata | undefined,
  { timeZone, now = new Date() }: FormDefaultsContext,
): Record<string, FieldValue> {
  return { Status: "Created", Invoice_Date: zonedDay(now, timeZone) };
}

/**
 * Invoice create / edit form rules. Subject and Account Name are required; Owner defaults to the
 * signed-in user; Status defaults to Created; Invoice Date to today. No "Edit page layout" link (no inventory chrome);
 * Save / Save and New / Cancel come from the shared shell.
 */
export const invoicesFormRules: FormRules = {
  owner: "Owner",
  initialFocus: "Owner",
  currencies: ["Sales_Commission"],
  fallbackColumns: {
    "Invoice Information": INVOICES_FORM_INFORMATION_COLUMNS,
  },
  ...BILLING_SHIPPING_FORM_RULES,
  omitted: INVOICES_FORM_OMITTED_FIELDS,
  defaultValues: buildInvoicesFormDefaults,
};
