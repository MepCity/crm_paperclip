import { AppError, errorText, ValidationError } from "../errors";
import type { FieldDefinition, ModuleMetadata } from "../records/contract";
import { PRICE_RANGES_FIELD } from "../records/price-books";
import { subformColumns } from "../records/subform";
import type { Upload } from "./history";
import { lineOf } from "./source-table";
import type { DependentMapping, ImportRowResult } from "./types";

const documentItems: Readonly<Record<string, string>> = {
  Quotes: "Quoted_Items",
  Sales_Orders: "Ordered_Items",
  Purchase_Orders: "Purchase_Items",
  Invoices: "Invoiced_Items",
};

export const documentItemsField = (module: string): string | undefined => documentItems[module];

type Column = Pick<FieldDefinition, "apiName" | "label" | "dataType" | "lookup" | "percent">;
const productColumns: Column[] = [
  {
    apiName: "Product_Name",
    label: "Product Name",
    dataType: "lookup",
    lookup: { module: "Products" },
  },
  { apiName: "Quantity", label: "Quantity", dataType: "double" },
  { apiName: "List_Price", label: "List Price", dataType: "currency" },
  { apiName: "Discount", label: "Discount", dataType: "currency" },
  {
    apiName: "Discount_Percentage",
    label: "Discount Percentage",
    dataType: "double",
    percent: true,
  },
  { apiName: "Line_Tax", label: "Tax", dataType: "multiselectpicklist" },
  { apiName: "Description", label: "Description", dataType: "textarea" },
  {
    apiName: "Price_Book_Name",
    label: "Price Book Name",
    dataType: "lookup",
    lookup: { module: "Price_Books" },
  },
];

const rangeColumns: Column[] = [
  { apiName: "From_Range", label: "From Range", dataType: "integer" },
  { apiName: "To_Range", label: "To Range", dataType: "integer" },
  { apiName: "Discount", label: "Discount", dataType: "double", percent: true },
];

const builtInColumns = (module: string, field: string) =>
  field === documentItemsField(module)
    ? productColumns
    : module === "Price_Books" && field === PRICE_RANGES_FIELD
      ? rangeColumns
      : undefined;

export function dependentFields(metadata: ModuleMetadata, module: string) {
  return metadata.fields.filter(
    (field) =>
      field.dataType === "subform" &&
      !field.readOnly &&
      (field.views.create || field.views.edit) &&
      (field.subform || builtInColumns(module, field.apiName)),
  );
}

export const isProductList = (module: string, field: FieldDefinition) =>
  documentItemsField(module) === field.apiName;

export function dependentColumns(
  module: string,
  field: FieldDefinition,
): readonly FieldDefinition[] {
  const columns = builtInColumns(module, field.apiName);
  if (!columns) return subformColumns(field);
  return columns.map((column) => ({
    ...column,
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: field.views,
  }));
}

export interface DependentSource {
  upload: Upload;
  settings: DependentMapping;
  /** Record IDs resolved in preflight, in main-file order. */
  parentIds?: (string | null)[];
}

export interface DependentPlan extends DependentSource {
  field: FieldDefinition;
  groups: Map<number, number[]>;
  orphans: ImportRowResult[];
}

/** Index each file once. Keep source row numbers for diagnostics. */
export function groupDependent(
  main: Upload,
  source: DependentSource,
  field: FieldDefinition,
): DependentPlan {
  const { upload, settings, parentIds } = source;
  const { mainColumn, parentColumn } = settings;
  if (
    !Number.isInteger(parentColumn) ||
    parentColumn < 0 ||
    parentColumn >= upload.headers.length ||
    (mainColumn === null
      ? !parentIds
      : !Number.isInteger(mainColumn) || mainColumn < 0 || mainColumn >= main.headers.length)
  )
    throw new ValidationError({
      dependents: [errorText("chooseImportParent", "Choose the parent columns.")],
    });

  const parents = new Map<string, number>();
  for (const [index, row] of main.rows.entries()) {
    const key = (mainColumn === null ? parentIds?.[index] : row[mainColumn])?.trim();
    if (!key) continue;
    const first = parents.get(key);
    if (first !== undefined) {
      const values = { file: main.fileName, first: lineOf(main, first), row: lineOf(main, index) };
      throw new AppError(
        "duplicate_parent",
        errorText(
          "duplicateImportParent",
          `${values.file}: rows ${values.first} and ${values.row} have the same parent ID.`,
          values,
        ),
      );
    }
    parents.set(key, index);
  }
  const groups = new Map<number, number[]>();
  const orphans: ImportRowResult[] = [];
  for (const [index, row] of upload.rows.entries()) {
    const parent = parents.get((row[parentColumn] ?? "").trim());
    if (parent === undefined) {
      orphans.push({
        row: lineOf(upload, index),
        fileName: upload.fileName,
        outcome: "error",
        code: "parent_not_found",
        field: field.apiName,
      });
    } else {
      const group = groups.get(parent);
      if (group) group.push(index);
      else groups.set(parent, [index]);
    }
  }
  return { ...source, field, groups, orphans };
}
