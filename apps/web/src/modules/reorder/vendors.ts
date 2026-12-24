import type { RecordData } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";

export interface ReorderProduct {
  id: string;
  name: string;
  code: string;
  stock: number;
  level: number;
  /** What brings the stock back to the reorder level. */
  quantity: number;
  price: number;
}
export interface ReorderVendor {
  id: string;
  name: string;
  products: ReorderProduct[];
}

/** Without these fields the page would take a stock it may not show for an empty one. */
export const REORDER_FIELDS = ["Reorder_Level", "Qty_in_Stock", "Vendor_Name"] as const;

const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * The vendors of the products whose stock is below their reorder level. A product without a
 * vendor cannot be ordered, and one whose level, stock or vendor the reader may not see is left
 * out.
 */
export function vendorsToReorderFrom(products: Iterable<RecordData | null>): ReorderVendor[] {
  const vendors = new Map<string, ReorderVendor>();
  for (const product of products) {
    if (!product) continue;
    const { fields } = product;
    const level = number(fields.Reorder_Level);
    const stock = fields.Qty_in_Stock == null ? 0 : number(fields.Qty_in_Stock);
    const vendor = fields.Vendor_Name as { id?: string; name?: string } | null | undefined;
    if (level === null || level <= 0 || stock === null || stock >= level) continue;
    if (!vendor?.id || isRestrictedId(vendor.id)) continue;
    const entry = vendors.get(vendor.id) ?? {
      id: vendor.id,
      name: vendor.name ?? "",
      products: [],
    };
    entry.products.push({
      id: product.id,
      name: text(fields.Product_Name),
      code: text(fields.Product_Code),
      stock,
      level,
      quantity: Math.max(1, Math.ceil(level - stock)),
      price: number(fields.Unit_Price) ?? 0,
    });
    vendors.set(vendor.id, entry);
  }
  return [...vendors.values()];
}
