import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { consumeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import { ReorderScreen } from "./reorder-screen";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
afterEach(() => {
  cleanup();
  push.mockClear();
});

const product = (id: string, quantity: number) => ({
  id,
  name: `Product ${id}`,
  code: "",
  stock: 0,
  level: quantity,
  quantity,
  price: 5,
});

it("opens the purchase order form with the ticked products of one vendor", async () => {
  const user = userEvent.setup();
  render(
    <ReorderScreen
      orgSlug="org"
      module="Products"
      vendors={[{ id: "v", name: "Depo", products: [product("a", 4), product("b", 2)] }]}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Vendor/ }));
  await user.click(screen.getByRole("option", { name: "Depo" }));
  const generate = screen.getByRole("button", { name: "Generate Purchase Order" });
  expect((generate as HTMLButtonElement).disabled).toBe(true);
  await user.click(screen.getByRole("checkbox", { name: /Product a/ }));
  await user.click(generate);
  expect(push).toHaveBeenCalledWith("/crm/org/tab/PurchaseOrders/create");
  expect(consumeRecordCreatePrefill("org", "Purchase_Orders")?.fields).toMatchObject({
    Vendor_Name: { module: "Vendors", id: "v", name: "Depo" },
    Purchase_Items: [{ Product_Name: { id: "a" }, Quantity: 4, List_Price: 5 }],
  });
});

it("says so when nothing is below its level", () => {
  render(<ReorderScreen orgSlug="org" module="Vendors" vendors={[]} />);
  expect(screen.getByText("No Vendor has Products below their reorder level.")).toBeTruthy();
});
