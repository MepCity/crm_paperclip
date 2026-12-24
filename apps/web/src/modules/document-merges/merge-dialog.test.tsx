import type { DocumentMerge } from "@crm/core/document-merges/model";
import { ConflictError, ForbiddenError, NotFoundError } from "@crm/core/errors";
import { DEFAULT_PAGE } from "@crm/core/inventory-templates/model";
import type { PrintDocument } from "@crm/core/inventory-templates/print";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { printFile } from "@/lib/print-file";
import { render } from "@/test/render";
import { MergeDialog } from "./merge-dialog";
import type { DocumentMergePort } from "./port";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/print-file", () => ({ printFile: vi.fn() }));
vi.mock("@/modules/emails/compose/record-compose", () => ({
  RecordCompose: ({ initialFiles }: { initialFiles: File[] }) => (
    <p>New email with {initialFiles.map(({ name }) => name).join()}</p>
  ),
}));
afterEach(cleanup);

const merge = (changes: Partial<DocumentMerge> = {}): DocumentMerge => ({
  ...{ id: "m", module: "Contacts", status: "ready", output: "pdf", problem: null },
  ...{ total: 1, done: 1, skipped: 0, attached: 0, fileName: "Letter.pdf", size: 10 },
  ...changes,
});
const letter = (html: string): PrintDocument => ({
  ...{ title: html, language: "en", page: DEFAULT_PAGE, headerOn: "all", footerOn: "all" },
  ...{ header: [], footer: [] },
  body: [
    { type: "text", html, align: "left", space: "none", background: "" },
  ] as unknown as PrintDocument["body"],
});
function testPort(answers: Partial<DocumentMergePort> = {}) {
  return {
    templates: vi.fn(async () => [
      { id: "t1", name: "Letter" },
      { id: "t2", name: "Notice" },
    ]),
    preview: vi.fn(async ({ templateId, recordId }) =>
      letter(`<p>${templateId} for ${recordId}</p>`),
    ),
    start: vi.fn(async () => merge()),
    get: vi.fn(async () => merge()),
    fileUrl: (id) => `/files/${id}`,
    file: vi.fn(async () => new File(["%PDF"], "Letter.pdf")),
    imageUrl: (source) => source,
    ...answers,
  } satisfies DocumentMergePort;
}
function open(
  recordIds: string[],
  port = testPort(),
  { language = "en" as "en" | "tr", recipient = undefined as never } = {},
) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider language={language}>
        <MergeDialog
          orgSlug="acme"
          module="Contacts"
          recordIds={recordIds}
          recipient={recipient}
          port={port}
          onClose={onClose}
        />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { port, onClose, user: userEvent.setup() };
}
const button = (name: string) => screen.getByRole("button", { name });
const ada = { name: "Ada", email: "ada@example.com" } as never;

it("shows each record in the chosen template and joins them into one file", async () => {
  const { port, user } = open(["a", "b"]);
  expect(await screen.findByText("t1 for a")).toBeDefined();
  await user.click(button("Next record"));
  expect(await screen.findByText("t1 for b")).toBeDefined();
  await user.click(screen.getByRole("button", { name: /Template/ }));
  await user.click(await screen.findByRole("option", { name: "Notice" }));
  expect(await screen.findByText("t2 for b")).toBeDefined();
  await user.click(screen.getByRole("radio", { name: "One PDF for each record (ZIP)" }));
  await user.click(screen.getByRole("checkbox", { name: "Attach each document to its record" }));
  await user.click(button("Create document"));
  expect(await screen.findByText("The document is ready")).toBeDefined();
  expect(port.start).toHaveBeenCalledWith({
    ...{ module: "Contacts", templateId: "t2", recordIds: ["a", "b"] },
    ...{ output: "zip", attach: true },
  });
});

it("prints the document of one record, or puts it into an email", async () => {
  const { user } = open(["a"], testPort(), { recipient: ada });
  await screen.findByText("t1 for a");
  expect(screen.queryByRole("radio")).toBeNull();
  await user.click(button("Create document"));
  await user.click(await screen.findByRole("button", { name: "Print" }));
  await waitFor(() => expect(printFile).toHaveBeenCalledOnce());
  await waitFor(() => expect(button("Send as email attachment")).toHaveProperty("disabled", false));
  await user.click(button("Send as email attachment"));
  expect(await screen.findByText("New email with Letter.pdf")).toBeDefined();
});

it("follows a long merge until it is done and says which records are missing", async () => {
  const long = { total: 40, fileName: null } as const;
  const get = vi
    .fn()
    .mockResolvedValueOnce(merge({ ...long, status: "running", done: 7 }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(merge({ total: 40, done: 40, skipped: 2, attached: 38 }));
  const start = vi.fn(async () => merge({ ...long, status: "queued", done: 0 }));
  const { user } = open(["a", "b"], testPort({ get, start }));
  await screen.findByText("t1 for a");
  await user.click(button("Create document"));
  await waitFor(() => expect(screen.getByRole("progressbar").getAttribute("value")).toBe("7"), {
    timeout: 4000,
  });
  expect(screen.getByRole("status").textContent).toContain("The bell tells you");
  expect(await screen.findByText("The document is ready", {}, { timeout: 6000 })).toBeDefined();
  expect(screen.getByRole("status").textContent).toMatch(/38.*2/s);
  expect(screen.queryByRole("button", { name: "Send as email attachment" })).toBeNull();
}, 15_000);

it("says why nothing was made, in the reader's language", async () => {
  const refused = async (failure: Error) => {
    const { user } = open(
      ["a", "b"],
      testPort({ start: vi.fn(async () => Promise.reject(failure)) }),
    );
    await screen.findByText("t1 for a");
    await user.click(button("Create document"));
    const text = (await screen.findByRole("alert")).textContent;
    cleanup();
    return text;
  };
  expect(await refused(new ConflictError("x"))).toMatch(/still being prepared/);
  expect(await refused(new ForbiddenError(undefined, "permission_denied"))).toMatch(/export/);

  const failed = merge({ status: "failed", problem: "too_large", fileName: null });
  const { user } = open(["a"], testPort({ start: vi.fn(async () => failed) }), { language: "tr" });
  await screen.findByText("t1 for a");
  await user.click(button("Belge oluştur"));
  expect((await screen.findByRole("alert")).textContent).toMatch(/büyük/);
  expect(screen.queryByRole("button", { name: "İndir" })).toBeNull();
  await user.click(button("Geri"));
  expect(await screen.findByText("t1 for a")).toBeDefined();
});

it("leads to the templates when the module has none, and marks a record that is left out", async () => {
  open(["a"], testPort({ templates: vi.fn(async () => []) }));
  expect((await screen.findByRole("link")).getAttribute("href")).toBe(
    "/crm/acme/settings/templates?type=merge",
  );
  cleanup();
  open(["a"], testPort({ preview: vi.fn(async () => Promise.reject(new NotFoundError())) }));
  await waitFor(() => expect(button("Create document")).toHaveProperty("disabled", true));
  expect(screen.queryByRole("alert")).toBeNull();
});
