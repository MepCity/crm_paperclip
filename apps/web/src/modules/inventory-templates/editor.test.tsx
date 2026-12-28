import type {
  DesignDefinition,
  TemplateBlock,
  TemplateDefinition,
} from "@crm/core/inventory-templates/model";
import { mergeToken } from "@crm/core/mail/merge";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { clearToasts, ToastProvider } from "@/components/ui/toast";
import { translator } from "@/i18n/catalogs";
import { render } from "@/test/render";
import { InventoryTemplateCreate } from "./create";
import { InventoryTemplateEditor } from "./editor";
import { designOf, mergeDesignOf, startOf } from "./gallery";
import { newBlock } from "./new-block";
import { createTestPort } from "./testing-port";

afterEach(() => {
  cleanup();
  clearToasts();
});

const t = translator("en");
const blank = designOf("blank", "Quotes", t);

async function open(initial: TemplateDefinition, port = createTestPort()) {
  const saved = vi.fn();
  render(
    <ToastProvider>
      <InventoryTemplateEditor
        titleId="title"
        port={port}
        module="Quotes"
        initial={initial}
        onSaved={saved}
        onClose={vi.fn()}
      />
    </ToastProvider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Template name" }), "Mine");
  await waitFor(() => expect(port.listFields).toHaveBeenCalled());
  return { port, saved, user };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const layout = () => screen.getByRole("region", { name: "Template layout" });
const names = () =>
  within(layout())
    .queryAllByRole("group")
    .map((group) => group.getAttribute("aria-label")?.split(",")[0]);
const savedDefinition = (port: ReturnType<typeof createTestPort>) =>
  port.create.mock.calls[0]?.[0].definition as DesignDefinition;

it("goes from the module over the gallery to the editor and saves a design", async () => {
  const port = createTestPort();
  const saved = vi.fn();
  const user = userEvent.setup();
  render(
    <ToastProvider>
      <InventoryTemplateCreate port={port} folderId="f" onSaved={saved} onClose={vi.fn()} />
    </ToastProvider>,
  );
  await user.click(button("Next"));
  expect(screen.getByRole("list", { name: "Designs" }).children).toHaveLength(9);
  await user.click(button("Modern"));
  await user.click(button("Save"));
  expect(screen.getByRole("alert").textContent).toMatch(/name/i);
  await user.type(screen.getByRole("textbox", { name: "Template name" }), "Blue");
  await user.click(button("Save"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(port.create).toHaveBeenCalledWith(
    expect.objectContaining({ module: "Quotes", name: "Blue", folderId: "f" }),
  );
});

it("adds, moves with the keyboard, undoes and redoes blocks", async () => {
  const { port, saved, user } = await open(blank);
  await user.click(button("Add Text"));
  await user.click(button("Add Product table"));
  const before = names();
  expect(before).toHaveLength(2);
  fireEvent.keyDown(button("Move Product table"), { key: "ArrowUp" });
  expect(names()).toEqual([...before].reverse());
  await user.click(button("Undo"));
  expect(names()).toEqual(before);
  await user.click(button("Undo"));
  expect(names()).toHaveLength(1);
  fireEvent.keyDown(layout(), { key: "z", metaKey: true, shiftKey: true });
  expect(names()).toEqual(before);
  await user.click(button("Save"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(savedDefinition(port).body.map(({ type }) => type)).toEqual(["text", "products"]);
});

it("always keeps the product name in the table and moves the other columns", async () => {
  const { port, user, saved } = await open(blank);
  await user.click(button("Add Product table"));
  const box = (name: string) => screen.getByRole("checkbox", { name });
  expect((box("Show Product Name") as HTMLInputElement).disabled).toBe(true);
  await user.click(box("Show Discount"));
  await user.click(box("Show Product Code"));
  await user.click(button("Move Product Name forward"));
  await user.click(button("Save"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const table = savedDefinition(port).body[0] as Extract<TemplateBlock, { type: "products" }>;
  expect(table.columns.map(({ field }) => field)).toEqual([
    "Product_Name",
    "Sequence_Number",
    "Quantity",
    "List_Price",
    "Tax",
    "Net_Total",
    "Product_Code",
  ]);
});

it("updates the product table when its name style and the page's amount format change", async () => {
  const { port, saved, user } = await open(blank);
  await user.click(button("Add Product table"));
  const cell = () => within(layout()).getAllByRole("cell", { name: /Product Name/ })[0];
  expect(cell()?.querySelector("strong")).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "Bold product name" }));
  expect(cell()?.querySelector("strong")?.textContent).toBe("Product Name");
  expect(cell()?.querySelector(".print-grid__product-note")?.textContent).toBe("Description");
  await user.click(button("Page settings"));
  await user.click(button("As in the CRM Amount format"));
  await user.click(
    screen.getByRole("option", { name: "Symbol after the amount, no empty decimals" }),
  );
  await user.click(button("Close"));
  expect(within(layout()).getByText("1,500 TRY")).toBeDefined();
  await user.click(button("Save"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(savedDefinition(port).page.amountFormat).toBe("symbolAfter");
  expect(savedDefinition(port).body[0]).toMatchObject({ boldProductName: true });
});

it("inserts the date-only variant as its own merge field", async () => {
  const port = createTestPort();
  port.listFields.mockResolvedValue({
    hasLogo: false,
    fields: ["Created_Time", "Created_Time:date"].map((name) => ({
      module: "Quotes",
      name,
      label: "Created Time",
    })),
  });
  const { user } = await open(startOf("text", "Quotes"), port);
  const input = screen.getByRole("textbox", {
    name: "Text of the template",
  }) as HTMLTextAreaElement;
  await user.clear(input);
  await user.type(input, "#");
  await user.click(await screen.findByRole("button", { name: /^Created Time \(date\)/ }));
  expect(input.value).toBe(mergeToken("Quotes", "Created_Time:date"));
  expect(screen.queryByText(/is not a field/)).toBeNull();
});

it("keeps blocks that cannot repeat out of the header", async () => {
  const { user } = await open(blank);
  await user.click(screen.getByRole("tab", { name: "Header" }));
  expect(screen.queryByRole("button", { name: "Add Product table" })).toBeNull();
  await user.click(button("Add Line"));
  await user.click(screen.getByRole("tab", { name: "Page" }));
  expect(names()).toEqual([]);
  expect(screen.getByRole("tab", { name: "Header (1)" })).toBeDefined();
});

it("marks a field that does not exist and asks before it is saved", async () => {
  const gone = {
    ...newBlock("field", "Quotes", t),
    id: "gone",
    field: "Quotes.Gone",
  } as TemplateBlock;
  const { port, saved, user } = await open({ ...blank, body: [gone] } as TemplateDefinition);
  expect(await screen.findByText(/^Quotes\.Gone is not a field/)).toBeDefined();
  expect(document.querySelector('[data-block-id="gone"]')?.className).toContain("outline-danger");
  await user.click(button("Show Quotes.Gone"));
  await user.click(button("Save"));
  expect(port.create).not.toHaveBeenCalled();
  await user.click(button("Keep editing"));
  await user.click(button("Choose field"));
  await user.click(await screen.findByRole("button", { name: /^Subject/ }));
  await waitFor(() => expect(screen.queryByText(/is not a field/)).toBeNull());
  await user.click(button("Save"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(savedDefinition(port).body[0]).toMatchObject({ field: "Quotes.Subject" });
});

it("inserts a field with # into plain text and wants the product name in its row", async () => {
  const { port, saved, user } = await open(startOf("text", "Quotes"));
  const text = screen.getByRole("textbox", { name: "Text of the template" });
  await user.clear(text);
  await user.type(text, "x #");
  await user.click(await screen.findByRole("button", { name: /^Quantity/ }));
  expect((text as HTMLTextAreaElement).value).toBe(`x \${Products.Quantity}`);
  await user.click(button("Save"));
  expect(screen.getByRole("alert").textContent).toBe(
    "Add the product name to the row that repeats for the products.",
  );
  await user.click(button("Insert merge field"));
  await user.click(await screen.findByRole("button", { name: /^Product Name/ }));
  await user.click(button("Save"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(port.create.mock.calls[0]?.[0].definition).toMatchObject({ kind: "text" });
});

it("takes out of the code what cannot be printed, and says so", async () => {
  const { port, saved, user } = await open(startOf("html", "Quotes"));
  await user.click(button("Source"));
  const code = screen.getByRole("textbox", { name: "Content of the template" });
  fireEvent.change(code, {
    target: { value: '<p onclick="x()">Hi</p><script>x()</script><img src="http://10.0.0.1/a">' },
  });
  await user.click(button("Source"));
  expect(await screen.findByText(/^Parts of the code/)).toBeDefined();
  await user.click(button("Save"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(port.create.mock.calls[0]?.[0].definition).toMatchObject({ html: "<p>Hi</p>" });
});

it("writes a letter with fields of the linked records, without the parts of a quote", async () => {
  const port = createTestPort();
  const phone = { module: "Contacts__Account_Name", name: "Phone", label: "Phone" };
  port.listFields.mockResolvedValue({
    hasLogo: false,
    fields: [
      { module: "Contacts", name: "Phone", label: "Phone" },
      { ...phone, link: { field: "Account_Name", label: "Account Name", module: "Accounts" } },
    ],
  });
  render(
    <ToastProvider>
      <InventoryTemplateEditor
        titleId="title"
        port={port}
        module="Contacts"
        initial={mergeDesignOf("blank", t)}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />
    </ToastProvider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Template name" }), "Letter");
  await waitFor(() => expect(port.listFields).toHaveBeenCalled());
  for (const name of ["Add Product table", "Add Totals", "Add Address"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  await user.click(button("Add Text"));
  await user.click(within(layout()).getByRole("textbox"));
  await user.click(button("Insert merge field"));
  const picker = within(await screen.findByRole("dialog", { name: "Insert merge field" }));
  await user.type(picker.getByRole("textbox"), "account phone");
  await user.click(picker.getByRole("button", { name: /Account Name/ }));
  await user.click(button("Save"));
  await waitFor(() => expect(port.create).toHaveBeenCalled());
  expect(JSON.stringify(savedDefinition(port).body)).toContain(
    mergeToken("Contacts__Account_Name", "Phone"),
  );
});
