import { expect, test } from "vitest";
import { productsRecordHeaderIdentity } from "./products-record-header";
import { productRecord } from "./test-metadata";

test("products record header identity extracts the name and product code", () => {
  const header = productsRecordHeaderIdentity(
    productRecord({ Product_Name: "Widget A", Product_Code: " W-A " }),
  );
  expect(header).toEqual({
    title: "Widget A",
    subtitle: "W-A",
    recordNavigation: true,
  });
});

test("products record header identity handles missing Product_Name", () => {
  const header = productsRecordHeaderIdentity(productRecord({}));
  expect(header.title).toBe("");
});
