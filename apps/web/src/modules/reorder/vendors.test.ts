import type { RecordData } from "@crm/core/records";
import { expect, it } from "vitest";
import { vendorsToReorderFrom } from "./vendors";

const product = (id: string, fields: Record<string, unknown>) =>
  ({ id, fields: { Product_Name: `Product ${id}`, ...fields } }) as unknown as RecordData;
const vendor = { module: "Vendors", id: "v1", name: "Vendor" };

it("groups the products below their reorder level by vendor", () => {
  const found = vendorsToReorderFrom([
    product("low", { Reorder_Level: 10, Qty_in_Stock: 2.5, Unit_Price: 7, Vendor_Name: vendor }),
    product("unknown stock", { Reorder_Level: 3, Vendor_Name: vendor }),
    product("at the level", { Reorder_Level: 5, Qty_in_Stock: 5, Vendor_Name: vendor }),
    product("no level", { Reorder_Level: 0, Qty_in_Stock: -1, Vendor_Name: vendor }),
    product("no vendor", { Reorder_Level: 5, Qty_in_Stock: 1 }),
    product("hidden vendor", {
      ...{ Reorder_Level: 5, Qty_in_Stock: 1 },
      Vendor_Name: { module: "Vendors", id: "restricted:hidden", name: "No access" },
    }),
    product("masked stock", { Reorder_Level: 5, Qty_in_Stock: "***", Vendor_Name: vendor }),
    null,
  ]);
  expect(found).toHaveLength(1);
  expect(found[0]?.name).toBe("Vendor");
  expect(found[0]?.products.map(({ id, quantity, price }) => [id, quantity, price])).toEqual([
    ["low", 8, 7],
    ["unknown stock", 3, 0],
  ]);
});
