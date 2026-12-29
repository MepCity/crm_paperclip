import type { ModuleApiName } from "@crm/core/records";

type ListsByParent<Value> = Readonly<Record<string, Readonly<Record<string, Value>>>>;

/**
 * Lists of records that name the open one in a lookup field: the module and the field. Their
 * Assign button gives existing records to it and New starts one that names it already.
 */
export const LIST_LINKS: ListsByParent<readonly [module: ModuleApiName, field: string]> = {
  Contacts: {
    cases: ["Cases", "Related_To"],
    quotes: ["Quotes", "Contact_Name"],
    "sales-orders": ["Sales_Orders", "Contact_Name"],
    "purchase-orders": ["Purchase_Orders", "Contact_Name"],
    invoices: ["Invoices", "Contact_Name"],
  },
  Accounts: { "sales-orders": ["Sales_Orders", "Account_Name"] },
  Deals: {
    quotes: ["Quotes", "Deal_Name"],
    "sales-orders": ["Sales_Orders", "Deal_Name"],
    cases: ["Cases", "Deal_Name"],
    invoices: ["Invoices", "Deal_Name__s"],
  },
  Campaigns: { deals: ["Deals", "Campaign_Source"] },
  Products: { cases: ["Cases", "Product_Name"], solutions: ["Solutions", "Product_Name"] },
  Quotes: { "sales-orders": ["Sales_Orders", "Quote_Name"] },
  Sales_Orders: { invoices: ["Invoices", "Sales_Order"] },
  Vendors: {
    products: ["Products", "Vendor_Name"],
    "purchase-orders": ["Purchase_Orders", "Vendor_Name"],
    contacts: ["Contacts", "Vendor_Name"],
  },
};
