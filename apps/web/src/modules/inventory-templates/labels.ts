import type { ProductColumn, TotalRow } from "@crm/core/inventory-templates/model";
import type { MessageKey } from "@/i18n/catalogs";

export const COLUMN_TITLES: Readonly<Record<ProductColumn, MessageKey>> = {
  Sequence_Number: "inventoryTemplates.columns.number",
  Product_Name: "records.print.productName",
  Product_Code: "inventoryTemplates.columns.code",
  Description: "inventoryTemplates.columns.description",
  Quantity: "records.print.quantity",
  List_Price: "records.print.listPrice",
  Total: "inventoryTemplates.columns.amount",
  Discount: "records.print.discount",
  Total_After_Discount: "inventoryTemplates.columns.afterDiscount",
  Tax: "records.print.tax",
  Line_Tax: "inventoryTemplates.columns.taxes",
  Net_Total: "records.print.total",
};
export const TOTAL_LABELS: Readonly<Record<TotalRow, MessageKey>> = {
  Sub_Total: "records.print.subTotal",
  Discount: "records.print.discount",
  Tax: "records.print.tax",
  Adjustment: "records.print.adjustment",
  Grand_Total: "records.print.grandTotal",
};
/** Texts; amounts and quantities stand at the right. */
export const LEFT_COLUMNS: ReadonlySet<ProductColumn> = new Set([
  "Sequence_Number",
  "Product_Name",
  "Product_Code",
  "Description",
]);

/** Stands for the owner of a record, who is a person and no record. */
export const OWNER_SOURCE = "Owner";

const FIXED_LABELS: Readonly<Record<string, MessageKey>> = {
  "Organization.Name": "inventoryTemplates.fields.organizationName",
  "Organization.Address": "inventoryTemplates.fields.organizationAddress",
  "Organization.Phone": "inventoryTemplates.fields.organizationPhone",
  "Organization.Mobile": "inventoryTemplates.fields.organizationMobile",
  "Organization.Fax": "inventoryTemplates.fields.organizationFax",
  "Organization.Email": "inventoryTemplates.fields.organizationEmail",
  "Organization.Website": "inventoryTemplates.fields.organizationWebsite",
  "Document.Title": "inventoryTemplates.fields.documentTitle",
  "Document.Today": "inventoryTemplates.fields.documentToday",
  "Users.Name": "inventoryTemplates.fields.userName",
  "Users.Email": "inventoryTemplates.fields.userEmail",
  "Owner.Name": "inventoryTemplates.fields.ownerName",
  "Owner.Email": "inventoryTemplates.fields.ownerEmail",
  "Page.Number": "inventoryTemplates.fields.pageNumber",
  "Page.Count": "inventoryTemplates.fields.pageCount",
};
/** What a field outside the module is called. */
export const fixedLabel = (t: (key: MessageKey) => string, source: string, field: string) => {
  const key = FIXED_LABELS[`${source}.${field}`];
  return key ? t(key) : field;
};
