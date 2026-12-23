import { mergeToken } from "@crm/core/mail/merge";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearToasts, ToastProvider } from "@/components/ui/toast";
import { render } from "@/test/render";
import { isBlockLayout } from "./blocks";
import { createFixtureTemplatesPort } from "./fixture-port";
import { TemplateCreate } from "./template-create";
import { TemplateEditor } from "./template-editor";

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:image");
});
afterEach(() => {
  cleanup();
  clearToasts();
});

const port = () => createFixtureTemplatesPort([{ name: "Old", bodyHtml: "<p>Old text</p>" }]);
async function edit(of = port(), id = "template-1") {
  const saved = vi.fn();
  render(
    <ToastProvider>
      <TemplateEditor
        titleId="title"
        port={of}
        module="Leads"
        template={await of.get(id)}
        onSaved={saved}
        onClose={vi.fn()}
      />
    </ToastProvider>,
  );
  return { port: of, saved, user: userEvent.setup() };
}
async function create(layout: string) {
  const of = createFixtureTemplatesPort();
  const saved = vi.fn();
  const user = userEvent.setup();
  render(<TemplateCreate port={of} onSaved={saved} onClose={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: layout }));
  await user.type(screen.getByRole("textbox", { name: "Template name" }), "New");
  return { port: of, saved, user };
}
async function save(user: ReturnType<typeof userEvent.setup>, saved: ReturnType<typeof vi.fn>) {
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(await screen.findByRole("menuitem", { name: "Save now" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  return saved.mock.calls[0]?.[0] as { bodyHtml: string; attachments: unknown[] };
}
const body = () => screen.getByRole("textbox", { name: "Template body" });
const png = new File(["png"], "logo.png", { type: "image/png" });
const order = () =>
  within(screen.getByRole("region", { name: "Email layout" }))
    .getAllByRole("group")
    .map((group) => group.getAttribute("aria-label"));

it("edits the HTML source and says what was not allowed", async () => {
  const { user, saved } = await edit();
  await user.click(screen.getByRole("button", { name: "Source" }));
  const code = screen.getByRole("textbox", { name: "HTML source" });
  expect((code as HTMLTextAreaElement).value).toBe("<p>Old text</p>");
  fireEvent.change(code, {
    target: { value: '<h2 onclick="x()">New</h2><script>alert(1)</script>' },
  });
  await user.click(screen.getByRole("button", { name: "Source" }));
  expect(body().innerHTML).toBe("<h2>New</h2>");
  expect(await screen.findByText(/not allowed in an email were removed/)).toBeTruthy();
  expect((await save(user, saved)).bodyHtml).toBe("<h2>New</h2>");
});

it("puts a table in the text and changes it", async () => {
  const { user, saved } = await edit();
  body().focus();
  await user.click(screen.getByRole("button", { name: "Table" }));
  await user.click(await screen.findByRole("button", { name: "Insert table" }));
  const table = () => body().querySelector("table");
  expect(table()?.rows).toHaveLength(2);
  const cell = table()?.rows[0]?.cells[1] as HTMLElement;
  for (const [change, rows, cells] of [
    ["Add row below", 3, 2],
    ["Add column to the right", 3, 3],
    ["Delete column", 3, 2],
  ] as const) {
    window.getSelection()?.collapse(table()?.rows[0]?.cells[1] ?? cell, 0);
    fireEvent.mouseUp(body());
    await user.click(screen.getByRole("button", { name: "Table" }));
    await user.click(await screen.findByRole("button", { name: change }));
    expect([table()?.rows.length, table()?.rows[0]?.cells.length], change).toEqual([rows, cells]);
  }
  expect((await save(user, saved)).bodyHtml).toContain("<td");
});

it("uploads an image, stores its file and changes it later", async () => {
  const { user, saved } = await edit();
  await user.click(screen.getByRole("button", { name: "Image" }));
  await user.upload(screen.getByLabelText("Image file"), png);
  await screen.findByText("logo.png");
  await user.type(screen.getByRole("textbox", { name: "Alternative text" }), "Our logo");
  await user.click(screen.getByRole("button", { name: "Insert image" }));
  const image = body().querySelector("img") as HTMLImageElement;
  await waitFor(() => expect(image.getAttribute("src")).toBe("blob:image"));

  await user.click(image);
  await user.click(screen.getByRole("button", { name: "Image" }));
  const width = screen.getByRole("textbox", { name: "Width in pixels" });
  await user.type(width, "120");
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect((await save(user, saved)).bodyHtml).toMatch(
    /<img src="cid:[0-9a-f-]{36}" alt="Our logo" width="120">$/,
  );
});

it("formats the marked text once the menu gave the focus back", async () => {
  const { user } = await edit();
  // A browser keeps the focus in an open menu; this page only tells what ran, and where.
  const focused: unknown[] = [];
  document.execCommand = vi.fn((command: string) => {
    if (command === "fontName") focused.push(document.activeElement);
    return true;
  });
  await user.click(screen.getByRole("button", { name: "Font" }));
  await user.click(await screen.findByRole("menuitem", { name: "Georgia" }));
  await waitFor(() => expect(focused).toEqual([body()]));
  expect(document.execCommand).toHaveBeenCalledWith("fontName", false, "Georgia");
  Reflect.deleteProperty(document, "execCommand");
});

it("adds and removes attachments, and refuses more than the limit", async () => {
  const { user, saved } = await edit();
  await user.click(screen.getByRole("button", { name: "Attachments" }));
  const input = screen.getByLabelText("File to attach");
  await user.upload(input, new File([new Uint8Array(4 * 1024 * 1024)], "big.pdf"));
  expect((await screen.findByRole("alert")).textContent).toContain("up to 3 MB in total");
  await user.upload(input, [new File(["a"], "a.txt"), new File(["b"], "b.txt")]);
  await user.click(await screen.findByRole("button", { name: "Remove a.txt" }));
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getByRole("button", { name: /Attachments \(1\)/ })).toBeTruthy();
  expect((await save(user, saved)).attachments).toMatchObject([{ name: "b.txt" }]);
});

it("saves an untouched layout exactly as it was", async () => {
  // Written by hand: not what the block editor itself would write.
  const bodyHtml = '<div data-block="page"><div data-block="text"><p>Hi</p></div><p>tail</p></div>';
  const of = createFixtureTemplatesPort([{ name: "Layout", bodyHtml }]);
  const { user, saved } = await edit(of);
  expect(order()).toEqual(["Text, 1 of 2", "Text, 2 of 2"]);
  await user.type(screen.getByRole("textbox", { name: "Template name" }), " 2");
  expect((await save(user, saved)).bodyHtml).toBe(bodyHtml);
});

it("builds a layout with the keyboard alone", async () => {
  const { user, saved } = await create("Blank");
  await user.click(screen.getByRole("button", { name: "Add Button" }));
  await user.click(screen.getByRole("button", { name: "Add Divider" }));
  expect(order()).toEqual(["Text, 1 of 3", "Button, 2 of 3", "Divider, 3 of 3"]);
  screen.getByRole("button", { name: "Move Divider" }).focus();
  await user.keyboard("{ArrowUp}{ArrowUp}");
  expect(order()).toEqual(["Divider, 1 of 3", "Text, 2 of 3", "Button, 3 of 3"]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Move Divider");
  expect(screen.getByRole("status").textContent).toBe("Divider is now 1 of 3");
  expect(screen.getByRole("button", { name: "Move Divider up" }).hasAttribute("disabled")).toBe(
    true,
  );

  await user.click(screen.getByRole("button", { name: "Choose Button" }));
  const label = screen.getByRole("textbox", { name: "Button text" });
  await user.clear(label);
  await user.type(label, "Visit us");
  const link = screen.getByRole("textbox", { name: "Link" });
  await user.type(link, "javascript:x");
  expect(await screen.findByText("Enter a web or email address.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Use a merge field as link" }));
  await user.click(await screen.findByRole("button", { name: /Company/ }));
  await user.click(screen.getByRole("button", { name: "Remove Button" }));
  await user.click(screen.getByRole("button", { name: "Choose Divider" }));
  await user.click(screen.getByRole("button", { name: "Duplicate Divider" }));
  expect(order()).toEqual(["Divider, 1 of 3", "Divider, 2 of 3", "Text, 3 of 3"]);
  expect(isBlockLayout((await save(user, saved)).bodyHtml)).toBe(true);
});

it("moves a block by dragging it, also into a column", async () => {
  const { user, saved } = await create("Two columns");
  const canvas = screen.getByRole("region", { name: "Email layout" });
  const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  const [into] = within(canvas).getAllByRole("textbox", { name: "Text, column 1, block 1" });
  fireEvent.dragStart(screen.getByRole("button", { name: "Add Divider" }), { dataTransfer });
  fireEvent.dragOver(into as HTMLElement, { dataTransfer, clientY: 5 });
  fireEvent.drop(into as HTMLElement, { dataTransfer });
  // This test page has no sizes, so the place is always before the block under the pointer.
  expect(order()).toContain("Divider, 1 of 2");
  // Columns do not go into a column: they land beside the whole row.
  fireEvent.dragStart(screen.getByRole("button", { name: "Add Columns" }), { dataTransfer });
  fireEvent.dragOver(into as HTMLElement, { dataTransfer, clientY: 5 });
  fireEvent.drop(into as HTMLElement, { dataTransfer });
  expect(order()).toContain("Columns, 3 of 5");
  expect(order()).toContain("Columns, 4 of 5");
  expect((await save(user, saved)).bodyHtml).toMatch(
    /data-block="column"[^>]*>.*data-block="divider"/,
  );
});

it("chooses an image for a block and writes a merge field where # was typed", async () => {
  const { user, saved } = await create("Single column");
  await user.click(screen.getByRole("button", { name: "Choose Image" }));
  await user.upload(screen.getByLabelText("Image file"), png);
  await waitFor(() =>
    expect(
      (screen.getByRole("textbox", { name: "Alternative text" }) as HTMLInputElement).value,
    ).toBe("logo"),
  );
  const text = screen.getByRole("textbox", { name: "Text, block 3" });
  text.textContent = "Dear #";
  fireEvent.focus(text);
  window.getSelection()?.collapse(text.firstChild, 6);
  fireEvent.input(text, { data: "#" });
  await user.click(await screen.findByRole("button", { name: /Last Name/ }));
  const { bodyHtml } = await save(user, saved);
  expect(bodyHtml).toMatch(/<img src="cid:[0-9a-f-]{36}" alt="logo"/);
  expect(bodyHtml).toContain(`>Dear ${mergeToken("Leads", "Last_Name")}</div>`);
});
