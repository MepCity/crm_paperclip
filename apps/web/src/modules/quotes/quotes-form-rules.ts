import type { FieldValue, RecordData } from "@crm/core/records";
import type { FormRules } from "@/components/records/form/form-model";
import { BILLING_SHIPPING_FORM_RULES } from "@/modules/accounts/accounts-form-rules";

export const QUOTES_FORM_CREATE_TITLE = "Create Quote";
export const QUOTES_FORM_EDIT_TITLE = "Edit Quote";
export const QUOTES_DELETE_CONFIRM_TITLE = "Delete Quote";
export const QUOTES_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Quote?";

/** System fields and autonumber excluded from inline edit. */
export const QUOTES_FORM_SYSTEM_FIELDS = [
  "Quote_Number",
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
export const QUOTES_FORM_OMITTED_FIELDS = [
  "Quote_Number",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  "id",
  "Last_Activity_Time",
  "Locked__s",
  "Connected_To__s",
  "Tag",
  "nearby_distance__s",
  "Discount_Percentage",
  "Header_Tax",
  "Header_Tax_Rates",
] as const;

/** Spec field order for Quote Information (research/specs/quotes.md section 2). */
export const QUOTES_FORM_INFORMATION_COLUMNS = [
  ["Owner", "Subject", "Quote_Stage", "Team", "Carrier"],
  ["Deal_Name", "Valid_Till", "Contact_Name", "Account_Name"],
] as const;

export function buildQuotesFormDefaults(): Record<string, FieldValue> {
  return { Quote_Stage: "Draft", Carrier: "FedEX" };
}

/**
 * Quote create / edit form rules. Subject and Account Name are required; Owner defaults to the
 * signed-in user; Quote Stage defaults to Draft; Carrier to FedEX. No "Edit page layout" link (no inventory chrome);
 * Save / Save and New / Cancel come from the shared shell.
 */
const ADDRESS_PARTS = [
  "Flat_House_No_Building_Apartment_Name",
  "Street",
  "City",
  "State",
  "Code",
  "Country",
  "Latitude",
  "Longitude",
] as const;

/** An account's billing and shipping address, under the same names on the quote. */
export function quoteAddressFromAccount(account: RecordData): Record<string, FieldValue> {
  const fill: Record<string, FieldValue> = {};
  for (const side of ["Billing", "Shipping"] as const)
    for (const part of ADDRESS_PARTS) {
      const value = account.fields[`${side}_${part}`];
      if (value !== undefined && value !== null) fill[`${side}_${part}`] = value;
    }
  return fill;
}

/** A deal's account; picking a deal then fills the account and, through it, the address. */
export function quoteAccountFromDeal(deal: RecordData): Record<string, FieldValue> {
  const account = deal.fields.Account_Name;
  return account ? { Account_Name: account } : {};
}

export const quotesFormRules: FormRules = {
  owner: "Owner",
  lookupFills: {
    Deal_Name: quoteAccountFromDeal,
    Account_Name: quoteAddressFromAccount,
  },
  initialFocus: "Owner",
  fallbackColumns: {
    "Quote Information": QUOTES_FORM_INFORMATION_COLUMNS,
  },
  ...BILLING_SHIPPING_FORM_RULES,
  omitted: QUOTES_FORM_OMITTED_FIELDS,
  defaultValues: buildQuotesFormDefaults,
};
