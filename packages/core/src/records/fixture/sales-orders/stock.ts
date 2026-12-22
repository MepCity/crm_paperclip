import type { FixtureModuleHooks } from "../hooks";

/**
 * The only stock effect that was observed (ADR 0022 §6): a new order in status Created raises the
 * demand of its products. Other statuses, edits, deletes and purchase orders are left open.
 */
export const orderDemand: NonNullable<FixtureModuleHooks["afterWrite"]> = (
  record,
  previous,
  ctx,
) => {
  if (previous || record.fields.Status !== "Created") return;
  const lines = Array.isArray(record.fields.Ordered_Items) ? record.fields.Ordered_Items : [];
  const wanted = new Map<string, number>();
  for (const line of lines as readonly {
    Product_Name?: { id?: string } | null;
    Quantity?: number;
  }[]) {
    const id = line.Product_Name?.id;
    if (id) wanted.set(id, (wanted.get(id) ?? 0) + (line.Quantity ?? 0));
  }
  const products = ctx.moduleStore("Products").records;
  for (const [id, quantity] of wanted) {
    const product = products.get(id);
    if (!product) continue;
    const demand = Number(product.fields.Qty_in_Demand ?? 0) + quantity;
    products.set(id, {
      ...product,
      fields: {
        ...product.fields,
        Qty_in_Demand: Math.round(demand * 100) / 100,
        Modified_Time: record.fields.Modified_Time ?? null,
        Modified_By: record.fields.Modified_By ?? null,
      },
    });
  }
};
