import type { PrintDocument, PrintLeaf } from "@crm/core/inventory-templates/print";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { InventoryRecordPrint } from "./inventory-record-print";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));
const compose = vi.hoisted(() => vi.fn());
vi.mock("@/modules/emails/compose/record-compose", async (original) => ({
  ...(await original<object>()),
  RecordCompose: (props: unknown) => {
    compose(props);
    return null;
  },
}));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

beforeEach(() => vi.stubGlobal("print", vi.fn()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

const look = { align: "left", background: "", space: "none" } as const;
/** What the server fills is proved with the server; here it is what the page draws of it. */
const filled = (...body: PrintLeaf[]): PrintDocument => ({
  title: "Quote",
  language: "en",
  page: {
    paper: "A4",
    landscape: false,
    margins: { top: 15, right: 15, bottom: 15, left: 15 },
    textSize: 13,
    color: "#222222",
  },
  header: [],
  body,
  footer: [],
  headerOn: "all",
  footerOn: "all",
});

function open(document: PrintDocument = filled(), language: "en" | "tr" = "en") {
  const pdf = new File(["%PDF-"], "Teklif.pdf", { type: "application/pdf" });
  const port = {
    print: vi.fn(async ({ templateId }: { templateId: string | null }) => ({
      document,
      templateId: templateId ?? "ready",
      templates: [
        { id: "ready", name: "Quote Template", isReady: true },
        { id: "own", name: "Own", isReady: false },
      ],
    })),
    printPdf: vi.fn(async (_input: unknown) => pdf),
    imageUrl: (source: string) => `/images/${source}`,
  };
  render(
    <LanguageProvider language={language}>
      <InventoryRecordPrint
        orgSlug="print"
        module="Quotes"
        singularLabel="Quote"
        port={port}
        record={{ id: "quote-1", fields: { Subject: "Printed quote", Email: "ada@example.com" } }}
      />
    </LanguageProvider>,
  );
  return { port, pdf, user: userEvent.setup() };
}

test("the document shows its texts, address, products and totals", async () => {
  open(
    filled(
      { ...look, type: "text", html: "<h2>Development CRM</h2>" },
      { ...look, type: "field", label: "Account Name", above: false, value: "Buyer Ltd" },
      {
        ...look,
        type: "address",
        title: "Billing Address",
        lines: ["Flat 7", "Main Street"],
        empty: "None",
      },
      { ...look, type: "address", title: "Shipping Address", lines: [], empty: "Nowhere" },
      {
        ...look,
        type: "products",
        headBackground: "",
        headColor: "",
        borders: "lines",
        stripes: false,
        columns: [
          { title: "Product Name", align: "left", width: 200 },
          { title: "Quantity", align: "right", width: 60 },
        ],
        rows: [[{ text: "Widget", note: "Blue" }, { text: "1,5" }]],
      },
      {
        ...look,
        type: "totals",
        width: 300,
        rows: [{ label: "Grand Total", value: "€108.00", strong: true }],
      },
    ),
  );
  const sheet = within(await screen.findByRole("region", { name: "Preview of the document" }));
  for (const text of ["Development CRM", "Buyer Ltd", "Flat 7", "Main Street", "Nowhere", "Blue"])
    expect(sheet.getByText(text, { exact: false })).toBeDefined();
  expect(sheet.getByRole("table", { name: "Line items" }).textContent).toContain("Widget");
  expect(sheet.getByText("€108.00")).toBeDefined();
});

test("nothing of a document can run or load anything", async () => {
  open(filled({ ...look, type: "text", html: '<img src="http://x/"><b onclick="x()">Hi</b>' }));
  const text = await screen.findByText("Hi");
  expect(text.outerHTML).toBe("<b>Hi</b>");
  expect(document.querySelector(".print-sheet img")).toBeNull();
});

test("the preview exposes the landscape paper width to the screen fit container", async () => {
  const document = filled();
  document.page.landscape = true;
  open(document);

  const sheet = await screen.findByRole("region", { name: "Preview of the document" });
  expect(sheet.parentElement?.hasAttribute("data-inventory-print-fit")).toBe(true);
  expect(sheet.style.width).toBe("1122px");
  expect(sheet.style.getPropertyValue("--print-sheet-width")).toBe(sheet.style.width);
  expect(sheet.style.minHeight).toBe("794px");
});

test("the page is labelled in the reader's language", async () => {
  open(filled(), "tr");
  expect((await screen.findAllByText("Teklif Şablonu")).length).toBeGreaterThan(0);
  expect(document.querySelector(".print-page__module")?.textContent).toBe("Teklif");
  expect(screen.getByRole("button", { name: "PDF indir" })).toBeDefined();
});

test("another template can be chosen, downloaded and attached to a message", async () => {
  const { port, pdf, user } = open();
  await user.click(await screen.findByRole("button", { name: /Quote Template/ }));
  await user.click(await screen.findByRole("option", { name: "Own" }));
  await waitFor(() =>
    expect(port.print).toHaveBeenLastCalledWith(expect.objectContaining({ templateId: "own" })),
  );
  await screen.findByRole("button", { name: /Own/ });
  await user.click(screen.getByRole("button", { name: "Download PDF" }));
  await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(pdf, "Teklif.pdf"));
  expect(port.printPdf).toHaveBeenCalledWith({
    module: "Quotes",
    recordId: "quote-1",
    templateId: "own",
  });
  await user.click(screen.getByRole("button", { name: "Send as email attachment" }));
  await waitFor(() =>
    expect(compose).toHaveBeenCalledWith(
      expect.objectContaining({
        initialFiles: [pdf],
        recipient: { address: "ada@example.com" },
        record: { module: "Quotes", id: "quote-1" },
      }),
    ),
  );
});

test("Export to PDF downloads the file once", async () => {
  window.history.replaceState(null, "", "/print?pdf=1");
  const { port } = open();
  await waitFor(() => expect(saveBlob).toHaveBeenCalledOnce());
  expect(port.printPdf).toHaveBeenCalledOnce();
  expect(window.print).not.toHaveBeenCalled();
});

test("a browser without a PDF viewer prints the page itself", async () => {
  const { port, user } = open();
  await screen.findByRole("button", { name: "Download PDF" });
  await user.click(screen.getByRole("button", { name: "Print" }));
  expect(window.print).toHaveBeenCalledOnce();
  expect(port.printPdf).not.toHaveBeenCalled();
});
