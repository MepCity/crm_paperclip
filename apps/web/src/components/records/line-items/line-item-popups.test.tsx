import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { LineItemsField } from "./line-items-field";

let writes: Record<string, unknown> = {};
let submitted = 0;
let client: ReturnType<typeof createClientRecordService>;
let ids: { vat: string; none: string; other: string };

function Harness({ items }: { items: unknown[] }) {
  const [values, setValues] = useState<Record<string, unknown>>({ Quoted_Items: items });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submitted += 1;
      }}
    >
      <LineItemsField
        field="Quoted_Items"
        title="Quoted Items"
        values={values}
        errors={{}}
        onChange={(next) => {
          writes = { ...writes, ...next };
          setValues((current) => ({ ...current, ...next }));
        }}
      />
      <button type="submit">Save</button>
    </form>
  );
}

const line = (id: string, taxes: string[] = []) => ({
  Product_Name: { module: "Products", id, name: "P" },
  Quantity: 1,
  List_Price: 200,
  Line_Tax: taxes.map((name) => ({ name })),
});

const show = (items: unknown[]) =>
  render(
    <ApiProvider orgSlug="popups" service={client}>
      <FormatProvider format={{ ...DEFAULT_FORMAT, locale: "tr-TR" }}>
        <Harness items={items} />
      </FormatProvider>
    </ApiProvider>,
  );

beforeEach(async () => {
  writes = {};
  submitted = 0;
  const service = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "popups",
    orgName: "Popups",
    userId: "u",
    role: "admin",
  });
  await service.saveTaxes([
    { name: "Sales Tax", percentage: 0 },
    { name: "Vat", percentage: 20 },
  ]);
  const make = async (Product_Name: string, Tax: string[]) =>
    (await service.create("Products", { Product_Name, Tax, Taxable: true })).id;
  ids = {
    vat: await make("Zz Vat", ["Vat"]),
    none: await make("Zz None", []),
    other: await make("Zz Sales", ["Sales Tax"]),
  };
  client = createClientRecordService(service, { listUsers: async () => [] });
});
afterEach(cleanup);

const trigger = (name: string) => screen.getByRole("button", { name });
const rows = () => writes.Quoted_Items as Record<string, unknown>[];

test("the discount applies on Done, with a comma decimal", async () => {
  const user = userEvent.setup();
  show([line(ids.vat)]);
  await user.click(trigger("Discount 1"));
  await user.click(screen.getByRole("radio", { name: "Percent (%)" }));
  await user.type(screen.getByRole("textbox", { name: "Discount 1 value" }), "12,5");
  // The page behind an open popup is hidden from the accessibility tree.
  const behind = screen.getByRole("button", { name: "Discount 1", hidden: true });
  expect(behind.textContent).toBe("0,00");
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(rows()[0]).toMatchObject({ Discount_Percentage: 12.5 });
  expect(trigger("Discount 1").textContent).toBe("25,00");
});

test("Enter means Done and does not submit the form", async () => {
  const user = userEvent.setup();
  show([line(ids.vat)]);
  await user.click(trigger("Discount"));
  await user.type(screen.getByRole("textbox", { name: "Discount value" }), "7,5{Enter}");
  expect(writes).toMatchObject({ Discount: 7.5 });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(submitted).toBe(0);
});

test.each(["Cancel", "Escape", "outside"])("%s forgets the draft", async (way) => {
  const user = userEvent.setup();
  show([line(ids.vat)]);
  for (const name of ["Discount 1", "Discount", "Tax 1", "Tax"]) {
    await user.click(trigger(name));
    const dialog = within(await screen.findByRole("dialog"));
    if (name.startsWith("Tax"))
      await user.click(await dialog.findByRole("checkbox", { name: "Vat - 20.0 %" }));
    else await user.type(dialog.getByRole("textbox"), "10");
    if (way === "Cancel") await user.click(dialog.getByRole("button", { name: "Cancel" }));
    else if (way === "Escape") await user.keyboard("{Escape}");
    else await user.click(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger(name).textContent).toBe("0,00");
  }
  expect(writes).toEqual({});
  await user.click(trigger("Discount 1"));
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("");
});

test("a line offers only its product's taxes and works with the keyboard", async () => {
  const user = userEvent.setup();
  show([line(ids.vat)]);
  trigger("Tax 1").focus();
  await user.keyboard("{Enter}");
  const vat = await screen.findByRole("checkbox", { name: "Vat - 20.0 %" });
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  vat.focus();
  await user.keyboard(" {Enter}");
  expect(rows()[0]?.Line_Tax).toEqual([{ name: "Vat", percentage: 20 }]);
  expect(trigger("Tax 1").textContent).toBe("40,00");
  expect(submitted).toBe(0);
});

test("a product without taxes says so; no product asks for one", async () => {
  const user = userEvent.setup();
  show([line(ids.none)]);
  await user.click(trigger("Tax 1"));
  await screen.findByText("No taxes are associated with this product.");
  expect(screen.queryByRole("checkbox")).toBeNull();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Add row" }));
  await user.click(trigger("Tax 2"));
  await screen.findByText("Choose a product first.");
});

test("a stored tax the product no longer has can be removed", async () => {
  const user = userEvent.setup();
  show([line(ids.other, ["Vat"])]);
  await user.click(trigger("Tax 1"));
  await user.click(await screen.findByRole("checkbox", { name: "Vat - 20.0 %" }));
  expect(screen.getByRole("checkbox", { name: "Sales Tax - 0.0 %" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(rows()[0]?.Line_Tax).toEqual([]);
  await user.click(trigger("Tax 1"));
  await screen.findByRole("checkbox", { name: "Sales Tax - 0.0 %" });
  expect(screen.queryByRole("checkbox", { name: "Vat - 20.0 %" })).toBeNull();
});

test("picking another product drops the taxes that are not its own", async () => {
  const user = userEvent.setup();
  show([line(ids.vat, ["Vat"])]);
  const entry = screen.getByRole("textbox", { name: "Product Name 1" });
  await user.clear(entry);
  await user.type(entry, "Zz Sales");
  await user.click(await screen.findByRole("button", { name: "Zz Sales" }));
  expect(rows()[0]).toMatchObject({
    Product_Name: { id: ids.other },
    Line_Tax: [{ name: "Sales Tax", percentage: 0 }],
  });
});

test("keyboard selection in the starter row applies the chosen product without submitting", async () => {
  const user = userEvent.setup();
  show([]);
  expect(writes).toEqual({});
  const entry = screen.getByRole("textbox", { name: "Product Name 1" });
  await user.type(entry, "Zz Vat");
  await screen.findByRole("button", { name: "Zz Vat" });
  await user.keyboard("{Escape}");
  expect(entry).toHaveProperty("value", "Zz Vat");
  expect(screen.queryByRole("button", { name: "Zz Vat" })).toBeNull();
  await user.type(entry, "{Backspace}t");
  await screen.findByRole("button", { name: "Zz Vat" });
  await user.keyboard("{Enter}");
  expect(rows()).toMatchObject([{ Product_Name: { id: ids.vat }, Quantity: 1 }]);
  expect(submitted).toBe(0);
});
