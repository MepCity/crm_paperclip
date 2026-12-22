import type { FieldValue, RecordData } from "@crm/core/records";
import type { FormRules } from "@/components/records/form/form-model";
import { cloneLineItems } from "@/components/records/line-items";

const PARTS = [
  "Country",
  "Flat_House_No_Building_Apartment_Name",
  "Street",
  "City",
  "State",
  "Code",
  "Latitude",
  "Longitude",
];

type Values = Record<string, FieldValue | undefined>;

/** Address parts of the chosen record under the names a document uses. */
const address = (chosen: RecordData, from: string, to: string, code = "Code"): Values =>
  Object.fromEntries(
    PARTS.map((part) => [
      `${to}_${part}`,
      chosen.fields[`${from}_${part === "Code" ? code : part}`],
    ]),
  );

const bothAddresses = (chosen: RecordData): Values => ({
  ...address(chosen, "Billing", "Billing"),
  ...address(chosen, "Shipping", "Shipping"),
});

/** An account brings its addresses. */
export const accountAutofill = {
  Account_Name: bothAddresses,
} satisfies FormRules["autofill"];

/** On a sales order a contact brings its mailing address and a quote everything it agreed on. */
export const salesOrderAutofill = {
  ...accountAutofill,
  Contact_Name: (chosen: RecordData) => address(chosen, "Mailing", "Billing", "Zip"),
  Quote_Name: (chosen: RecordData) => {
    const { Quoted_Items: lines, ...totals } = cloneLineItems(
      chosen.fields,
      "Quoted_Items",
    ) as Values;
    return {
      Subject: chosen.fields.Subject,
      Account_Name: chosen.fields.Account_Name,
      Deal_Name: chosen.fields.Deal_Name,
      Contact_Name: chosen.fields.Contact_Name,
      ...bothAddresses(chosen),
      ...totals,
      Ordered_Items: lines,
    };
  },
} satisfies FormRules["autofill"];
