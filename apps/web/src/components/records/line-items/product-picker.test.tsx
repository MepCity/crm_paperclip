import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import type { ProductForLine } from "@crm/core/records/line-items";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  await service.create("Products", { Product_Name: "Brass Flange", Product_Code: "P-01" });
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

test("keeps the typed text when scrolling the page closes the list", async () => {
  const user = userEvent.setup();
  await user.type(entry(), "zi");
  await screen.findByRole("button", { name: "Zinc Pipe" });
  fireEvent.scroll(document);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Zinc Pipe" })).toBeNull());
  expect(entry().value).toBe("zi");
  await user.keyboard("nc pi");
  expect(entry().value).toBe("zinc pi");
  await user.click(await screen.findByRole("button", { name: "Zinc Pipe" }));
  expect(entry().value).toBe("Zinc Pipe");
});

test("Escape cancels a product edit even after scrolling closes its list", async () => {
  const user = userEvent.setup();
  await user.type(entry(), "Zinc Pipe");
  await user.click(await screen.findByRole("button", { name: "Zinc Pipe" }));
  await user.clear(entry());
  await user.type(entry(), "Zinc Plate");
  await screen.findByRole("button", { name: "Zinc Plate" });
  fireEvent.scroll(document);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Zinc Plate" })).toBeNull());

  await user.keyboard("{Escape}");
  expect(entry().value).toBe("Zinc Pipe");
  await user.tab();
  expect(entry().value).toBe("Zinc Pipe");
  expect(picked.map((product) => product.Product_Name)).toEqual(["Zinc Pipe"]);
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

test("opens the product window and takes the chosen product with all its values", async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Choose Product" }));
  await user.click(await screen.findByRole("radio", { name: "Zinc Plate" }));
  await waitFor(() =>
    expect(picked.map((product) => product.Product_Name)).toEqual(["Zinc Plate"]),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(entry().value).toBe("Zinc Plate");
});

test("creates a product from the list and puts it on the line", async () => {
  const user = userEvent.setup();
  await user.type(entry(), "Copper Rod");
  await user.click(await screen.findByRole("button", { name: "New Product" }));
  await user.click(await screen.findByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(picked.map((product) => product.Product_Name)).toEqual(["Copper Rod"]),
  );
  expect(entry().value).toBe("Copper Rod");
});

test("offers the product code in brackets and the new product action from the keyboard", async () => {
  const user = userEvent.setup();
  await user.type(entry(), "brass");
  const hit = await screen.findByRole("button", { name: "Brass Flange (P-01)" });
  expect(hit.textContent).toContain("(P-01)");
  await user.clear(entry());
  await user.type(entry(), "Copper Tube");
  await screen.findByText("No active products found");
  await user.keyboard("{ArrowDown}{Enter}");
  expect(await screen.findByRole("button", { name: "Save" })).toBeTruthy();
});
