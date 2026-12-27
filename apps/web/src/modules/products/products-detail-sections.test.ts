import { expect, test } from "vitest";
import {
  buildProductsBusinessCardFields,
  buildProductsDetailSections,
} from "./products-detail-sections";
import { productField, productMetadata, productRecord } from "./test-metadata";

test("products business card is empty", () => {
  const meta = productMetadata();
  const record = productRecord();
  expect(buildProductsBusinessCardFields(meta, record)).toEqual([]);
});

test("uses card order, preserves zero and null, and omits restricted fields", () => {
  const names = ["Product_Category", "Unit_Price", "Vendor_Name", "Qty_Ordered", "Qty_in_Stock"];
  const fields = names.map((name) =>
    name === "Vendor_Name"
      ? productField(name, {
          views: { view: false, create: false, edit: false, quickCreate: false },
        })
      : productField(name),
  );
  const meta = { ...productMetadata(fields), businessCardFields: names };
  const record = productRecord({
    Product_Category: null,
    Unit_Price: 30,
    Vendor_Name: "Restricted",
    Qty_Ordered: 0,
  });
  expect(
    buildProductsBusinessCardFields(meta, record).map(({ field, value }) => [field.apiName, value]),
  ).toEqual([
    ["Product_Category", null],
    ["Unit_Price", 30],
    ["Qty_Ordered", 0],
  ]);
});

test("products detail sections show the vendor and project layout columns", () => {
  const meta = productMetadata([
    productField("Product_Name", {
      views: { view: true, create: true, edit: true, quickCreate: false },
    }),
    productField("Vendor_Name", {
      views: { view: true, create: true, edit: true, quickCreate: false },
    }),
    productField("Unit_Price", {
      views: { view: true, create: true, edit: true, quickCreate: false },
    }),
  ]);
  meta.layout = [
    {
      label: "Product Information",
      columnCount: 2,
      columns: [["Product_Name"], ["Vendor_Name"]],
      fields: ["Product_Name", "Vendor_Name"],
    },
    {
      label: "Price Information",
      columnCount: 2,
      columns: [["Unit_Price"], []],
      fields: ["Unit_Price"],
    },
  ];

  const record = productRecord({
    Product_Name: "Sample",
    Vendor_Name: { module: "Vendors", id: "1", name: "Vendor X" },
    Unit_Price: 100,
  });

  const sections = buildProductsDetailSections(meta, record);
  expect(sections).toHaveLength(2);
  const infoSection = sections[0];
  expect(infoSection).toBeDefined();
  if (!infoSection) throw new Error("Missing info section");
  expect(infoSection.title).toBe("Product Information");
  expect(infoSection.fields).toHaveLength(2);
  const firstField = infoSection.fields[0];
  expect(firstField).toBeDefined();
  if (!firstField) throw new Error("Missing first field");
  expect(firstField.field.apiName).toBe("Product_Name");
  expect(infoSection.fields.some((f) => f.field.apiName === "Vendor_Name")).toBe(true);
});
