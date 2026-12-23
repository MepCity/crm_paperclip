import { mergeToken } from "@crm/core/mail/merge";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createFixtureTemplatesPort } from "./fixture-port";
import { TemplateCreate } from "./template-create";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

it("selects a module, opens the gallery and editor, preserves text across modes and stores the template", async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const saved = vi.fn();
  const port = createFixtureTemplatesPort();
  render(<TemplateCreate port={port} onSaved={saved} onClose={close} />);
  expect(screen.getByRole("dialog", { name: "Create Email Template" })).toBeDefined();
  await user.click(screen.getByRole("button", { name: /Select Module/ }));
  await user.click(screen.getByRole("option", { name: "Contacts" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("heading", { name: "Template Gallery" })).toBeDefined();
  expect(screen.getByRole("heading", { name: "Basic 6" })).toBeDefined();
  expect(screen.getByText("Blank")).toBeDefined();
  for (const category of [
    "All",
    "Basic",
    "Celebration",
    "Invitation",
    "Follow-up",
    "Product Promotion",
    "Notification",
  ])
    expect(screen.getByRole("button", { name: category })).toBeDefined();
  await user.click(screen.getByRole("button", { name: "Add HTML / Plain Text" }));
  await user.type(screen.getByRole("textbox", { name: "Template name" }), "Welcome");
  await user.type(screen.getByRole("textbox", { name: "Template body" }), "Hello there");
  await user.click(screen.getByRole("button", { name: "Plain text" }));
  expect(screen.getByRole("textbox", { name: "Template body" }).textContent).toBe("Hello there");
  const toolbar = screen.getByRole("toolbar", { name: "Template formatting" });
  expect(within(toolbar).getByRole("button", { name: "HTML" })).toBeDefined();
  expect(within(toolbar).getByRole("button", { name: "Show Tips" })).toBeDefined();
  expect(within(toolbar).getByRole("button", { name: "Bold" })).toBeDefined();
  await user.click(screen.getByRole("button", { name: "HTML" }));
  expect(screen.getByRole("textbox", { name: "Template body" }).textContent).toBe("Hello there");
  await user.click(screen.getByRole("button", { name: "Save" }));
  const menu = screen.getByRole("menu", { name: "Save" });
  expect(within(menu).getByRole("menuitem", { name: "Save now" })).toBeDefined();
  await user.click(within(menu).getByRole("menuitem", { name: "Save as draft" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect((await port.list()).templates).toMatchObject([
    { name: "Welcome", module: "Contacts", status: "draft", bodyHtml: "Hello there" },
  ]);
});

it("cancels the module dialog without entering the gallery", async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  render(<TemplateCreate port={createFixtureTemplatesPort()} onSaved={vi.fn()} onClose={close} />);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledOnce();
});

it("renders the observed Turkish gallery labels and editor mode without replacing the HTML canvas", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <TemplateCreate port={createFixtureTemplatesPort()} onSaved={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Sonraki" }));
  expect(screen.getByRole("heading", { name: "Temel 6" })).toBeDefined();
  for (const name of ["Tümü", "Temel", "Kutlama", "Davet", "İzleme", "Ürün Promosyonu", "Bildirim"])
    expect(screen.getByRole("button", { name })).toBeDefined();
  for (const name of [
    "Boş",
    "Tek sütun",
    "İki sütun",
    "Görüntü 1 ile iki sütun",
    "Görüntü 2 ile iki sütun",
    "Üç sütun",
  ])
    expect(screen.getByText(name, { exact: true })).toBeDefined();
  await user.click(screen.getByRole("button", { name: "Kutlama" }));
  expect(screen.queryByText("Boş", { exact: true })).toBeNull();
  await user.click(screen.getByRole("button", { name: "HTML/Düz Metin ekle" }));
  const body = screen.getByRole("textbox", { name: "Şablon içeriği" });
  await user.type(body, "Merhaba");
  const plain = screen.getByRole("button", { name: "Düz metin" });
  expect(plain.closest('[role="toolbar"]')).not.toBeNull();
  await user.click(plain);
  expect(screen.getByRole("textbox", { name: "Şablon içeriği" })).toBe(body);
  expect(body.getAttribute("contenteditable")).toBe("true");
  expect(body.textContent).toBe("Merhaba");
  expect(screen.getByRole("button", { name: "HTML" })).toBeDefined();
  expect(screen.getByRole("button", { name: "İpuçlarını Göster" })).toBeDefined();
});

it("needs a name and puts merge fields where the work is", async () => {
  const user = userEvent.setup();
  const port = createFixtureTemplatesPort();
  const saved = vi.fn();
  render(<TemplateCreate port={port} onSaved={saved} onClose={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Add HTML / Plain Text" }));
  const save = async () => {
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("menuitem", { name: "Save now" }));
  };
  await save();
  expect((await screen.findByRole("alert")).textContent).toBe("Enter a template name.");
  await user.type(screen.getByRole("textbox", { name: "Template name" }), "Hello");

  await user.type(screen.getByRole("textbox", { name: "Template subject" }), "Hi #");
  await user.click(await screen.findByRole("button", { name: /Company/ }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Insert merge field" })).toBeNull(),
  );

  const body = screen.getByRole("textbox", { name: "Template body" });
  body.textContent = "Dear #";
  const text = body.firstChild as Text;
  window.getSelection()?.collapse(text, 6);
  fireEvent.focus(body);
  fireEvent.input(body, { data: "#" });
  await user.type(await screen.findByRole("textbox", { name: "Search fields" }), "last");
  await user.click(screen.getByRole("button", { name: /Last Name/ }));
  await save();
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(await port.get("template-1")).toMatchObject({
    subject: `Hi ${mergeToken("Leads", "Company")}`,
    bodyHtml: `Dear ${mergeToken("Leads", "Last_Name")}`,
  });
});

it("previews the text with a record", async () => {
  const user = userEvent.setup();
  const port = createFixtureTemplatesPort();
  render(<TemplateCreate port={port} onSaved={vi.fn()} onClose={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Add HTML / Plain Text" }));
  const body = screen.getByRole("textbox", { name: "Template body" });
  body.textContent = `Dear ${mergeToken("Leads", "Last_Name")}`;
  fireEvent.input(body);
  await user.click(screen.getByRole("button", { name: "Preview" }));
  const frame = (await screen.findByTitle("Message preview")) as HTMLIFrameElement;
  expect(frame.srcdoc).toContain("Dear Value");
  // Nothing in the message can run.
  expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
  await user.click(screen.getByRole("button", { name: "Mobile" }));
  expect(screen.getByTitle("Message preview").style.width).toBe("375px");
  expect(screen.getByRole("button", { name: /Example Record/ })).toBeDefined();
});
