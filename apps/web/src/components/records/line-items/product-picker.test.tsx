import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import type { ProductForLine } from "@crm/core/records/line-items";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { ProductPicker } from "./product-picker";

const picked: ProductForLine[] = [];
function Harness() {
  const [product, setProduct] = useState<ProductForLine | null>(null);
  return (
    <>
      <ProductPicker
        label="Product"
        value={product ? { id: product.id, name: product.Product_Name } : null}
        onPick={(next) => {
          picked.push(next);
          setProduct(next);
        }}
      />
      <button type="button">Elsewhere</button>
    </>
  );
}

beforeEach(async () => {
  picked.length = 0;
  const service = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "products",
    orgName: "Products",
    userId: "u",
    role: "admin",
  });
  for (const Product_Name of ["Zinc Pipe", "Zinc Plate"])
    await service.create("Products", { Product_Name });
  render(
    <ApiProvider
      orgSlug="products"
      service={createClientRecordService(service, { listUsers: async () => [] })}
    >
      <Harness />
    </ApiProvider>,
  );
});
afterEach(cleanup);

const entry = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Product" });

test("picks a product with the arrow keys and Enter", async () => {
  const user = userEvent.setup();
  await user.type(entry(), "zinc");
  await screen.findByRole("button", { name: "Zinc Pipe" });
  const names = screen.getAllByRole("button", { name: /Zinc/ }).map((button) => button.textContent);
  await user.keyboard("{ArrowDown}{Enter}");
  expect(picked.map((product) => product.Product_Name)).toEqual([names[1]]);
  expect(entry().value).toBe(names[1]);
});

test("keeps text that matches no product and says so", async () => {
  const user = userEvent.setup();
  await user.type(entry(), "Copper");
  await screen.findByText("No active products found");
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  expect(entry().value).toBe("Copper");
  expect(screen.getByRole("alert").textContent).toContain('No matching product for "Copper"');
  expect(picked).toEqual([]);
});
