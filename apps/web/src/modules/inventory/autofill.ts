import type { FieldValue, JsonObject, RecordData } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import type { FormRules } from "@/components/records/form/form-model";
import { cloneLineItems } from "@/components/records/line-items";
import { quoteAddressFromAccount } from "../quotes/quotes-form-rules";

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

/**
 * The address of the chosen record under the names a document uses. Its blanks are `null`, so an
 * address is taken as a whole and never mixed with the one it replaces; a record without any
 * address offers nothing.
 */
function address(chosen: RecordData, from: string, to: string, code = "Code"): Values {
  const parts = PARTS.map(
    (part) =>
      [`${to}_${part}`, chosen.fields[`${from}_${part === "Code" ? code : part}`] ?? null] as const,
  );
  return parts.some(([, value]) => value !== null && value !== "") ? Object.fromEntries(parts) : {};
}

/**
 * What a sales order takes from its lookups. An account fills what is still empty, as on a quote.
 * A contact brings its mailing address and a quote everything it agreed on, and both replace what
 * the order held, as observed in the reference.
 */
export const salesOrderFills = {
  replacingFills: ["Contact_Name", "Quote_Name"],
  lookupFills: {
    Account_Name: quoteAddressFromAccount,
    Contact_Name: (chosen: RecordData) => address(chosen, "Mailing", "Billing", "Zip"),
    Quote_Name: (chosen: RecordData) => {
      const { Quoted_Items: lines, ...totals } = cloneLineItems(
        chosen.fields,
        "Quoted_Items",
      ) as Values;
      return {
        Subject: chosen.fields.Subject,
        Account_Name: chosen.fields.Account_Name,
        // A quote without a deal clears the one chosen before.
        Deal_Name: chosen.fields.Deal_Name,
        Contact_Name: chosen.fields.Contact_Name ?? undefined,
        ...address(chosen, "Billing", "Billing"),
        ...address(chosen, "Shipping", "Shipping"),
        ...totals,
        Ordered_Items: Array.isArray(lines)
          ? (lines as unknown as readonly { Price_Book_Name?: { id?: unknown } | null }[]).map(
              // A book the user may not see cannot be named again; the agreed price stays.
              (line) =>
                (isRestrictedId(line.Price_Book_Name?.id)
                  ? { ...line, Price_Book_Name: null }
                  : line) as unknown as JsonObject,
            )
          : undefined,
      };
    },
  },
} satisfies Pick<FormRules, "lookupFills" | "replacingFills">;
