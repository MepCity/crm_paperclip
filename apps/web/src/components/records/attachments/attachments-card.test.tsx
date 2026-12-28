import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { ApiProvider } from "@/lib/api/client/provider";
import { type AttachmentRow, AttachmentsCard, formatAttachmentSize } from "./attachments-card";
import { AttachmentsCardContainer } from "./attachments-card-container";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const file: AttachmentRow = {
  id: "a1",
  fileName: "plan.pdf",
  size: 1500,
  type: "file",
  attachedBy: "Ada",
  createdTime: "Oct 1, 2026",
};
const link: AttachmentRow = {
  id: "a2",
  fileName: "https://example.com/x",
  size: 0,
  type: "link",
  linkUrl: "https://example.com/x",
  attachedBy: "Bob",
  createdTime: "Oct 2, 2026",
};

function setup(props: Partial<React.ComponentProps<typeof AttachmentsCard>> = {}) {
  const p = {
    rows: [] as AttachmentRow[],
    onAttach: vi.fn(),
    onFilesSelected: vi.fn(),
    onDownload: vi.fn(),
    onDelete: vi.fn(),
    ...props,
  };
  render(<AttachmentsCard {...p} />);
  return p;
}

test("empty state has no badge or column headers", () => {
  setup();
  expect(screen.getByText("No Attachment")).toBeTruthy();
  expect(screen.queryByRole("columnheader")).toBeNull();
  expect(document.querySelector("[data-part=count]")).toBeNull();
});

test("menu opens, flips chevron, and offers the four sources", async () => {
  const user = userEvent.setup();
  const p = setup();
  const btn = screen.getByRole("button", { name: "Attach" });
  expect(btn.querySelector("[data-chevron=down]")).toBeTruthy();
  await user.click(btn);
  expect(btn.querySelector("[data-chevron=up]")).toBeTruthy();
  const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
  expect(items).toEqual(["Upload File", "Documents", "Other Cloud Drives", "Link (URL)"]);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await user.click(btn);
  await user.click(screen.getByRole("menuitem", { name: "Link (URL)" }));
  expect(p.onAttach).toHaveBeenCalledWith("link");
});

test("Upload File opens the picker and reports files", async () => {
  const user = userEvent.setup();
  const p = setup();
  await user.click(screen.getByRole("button", { name: "Attach" }));
  await user.click(screen.getByRole("menuitem", { name: "Upload File" }));
  const input = document.querySelector("input[type=file]") as HTMLInputElement;
  expect(input.multiple).toBe(true);
  const f = new File(["x"], "a.txt", { type: "text/plain" });
  await user.upload(input, f);
  expect(p.onFilesSelected).toHaveBeenCalledWith([f]);
});

test("filled rows, size format, link row, badge", async () => {
  const user = userEvent.setup();
  const p = setup({ rows: [file, link] });
  expect(document.querySelector("[data-part=count]")?.textContent).toBe("2");
  expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
    "File Name",
    "Attached By",
    "Date Added",
    "Size",
    "Actions",
  ]);
  expect(screen.getByText("1.5 KB")).toBeTruthy();
  expect(formatAttachmentSize(2_500_000)).toBe("2.5 MB");
  await user.click(screen.getByRole("button", { name: "plan.pdf" }));
  expect(p.onDownload).toHaveBeenCalledWith(file);
  const a = screen.getByRole("link", { name: "https://example.com/x" });
  expect(a.getAttribute("target")).toBe("_blank");
  expect(a.getAttribute("rel")).toBe("noopener noreferrer");
});

test("delete asks for confirmation; cancel keeps, confirm deletes", async () => {
  const user = userEvent.setup();
  const p = setup({ rows: [file] });
  await user.click(screen.getByRole("button", { name: "Delete plan.pdf" }));
  const dlg = screen.getByRole("alertdialog");
  expect(within(dlg).getByText("Are you sure you want to delete this attachment?")).toBeTruthy();
  await user.click(within(dlg).getByRole("button", { name: "Cancel" }));
  expect(p.onDelete).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Delete plan.pdf" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  expect(p.onDelete).toHaveBeenCalledWith(file);
});

test("upload progress and error rows", () => {
  setup({
    uploading: [
      { id: "upload-1", name: "big.pdf", progress: 40 },
      { id: "upload-2", name: "bad.exe", progress: 0, error: "File type not allowed" },
    ],
  });
  expect(screen.getByText("big.pdf")).toBeTruthy();
  expect(screen.getByText("40%")).toBeTruthy();
  expect(screen.getByText("File type not allowed").className).toContain("text-danger");
});

function holdUpload() {
  let respond = (_response: Response) => {};
  const pending = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  return { pending, respond };
}

function renderUploadCard(
  fetchAttachment: (input: string, init?: RequestInit) => Promise<Response>,
) {
  vi.stubGlobal("fetch", fetchAttachment);
  render(
    <ApiProvider orgSlug="attachments">
      <AttachmentsCardContainer parentModule="Leads" parentId="lead-1" targetId="attachments" />
    </ApiProvider>,
  );
  return screen.getByLabelText<HTMLInputElement>("Upload files");
}

const pdf = (name: string) => new File(["content"], name, { type: "application/pdf" });

test("shows each upload's progress or error while the other files are still running", async () => {
  const user = userEvent.setup();
  const first = holdUpload();
  const last = holdUpload();
  const stored: string[] = [];
  const input = renderUploadCard(async (_address, init) => {
    if (init?.method !== "POST")
      return Response.json({
        data: stored.map((name) => ({
          id: name,
          File_Name: name,
          Size: 20,
          $type: "file",
          Created_Time: "2026-10-01T00:00:00Z",
          Created_By: null,
        })),
        info: { total: stored.length, more_records: false },
      });
    const file = (init.body as FormData).get("file") as File;
    if (file.name === "rejected.pdf") return new Response(null, { status: 415 });
    const response = await (file.name === "first.pdf" ? first.pending : last.pending);
    if (response.ok) stored.push(file.name);
    return response;
  });
  await screen.findByText("No Attachment");
  await user.upload(input, [pdf("first.pdf"), pdf("rejected.pdf"), pdf("last.pdf")]);
  const row = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) }));
  expect(row("first.pdf").getByRole("progressbar").hasAttribute("value")).toBe(false);
  expect(row("last.pdf").getByText("0%")).toBeTruthy();

  first.respond(new Response(null, { status: 201 }));
  expect(await row("rejected.pdf").findByRole("alert")).toBeTruthy();
  expect(row("rejected.pdf").queryByRole("progressbar")).toBeNull();
  expect(row("first.pdf").getByText("100%")).toBeTruthy();
  expect(row("last.pdf").getByRole("progressbar").hasAttribute("value")).toBe(false);

  last.respond(new Response(null, { status: 201 }));
  expect(await screen.findByRole("button", { name: "last.pdf" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "first.pdf" })).toBeTruthy();
  expect(row("rejected.pdf").getByRole("alert")).toBeTruthy();
});

test("appends a second selection with the same filename and retains errors from both batches", async () => {
  const user = userEvent.setup();
  const first = holdUpload();
  const second = holdUpload();
  const requests = vi.fn().mockReturnValueOnce(first.pending).mockReturnValueOnce(second.pending);
  const input = renderUploadCard(async (_address, init) =>
    init?.method === "POST" ? requests() : new Response(null, { status: 204 }),
  );
  await screen.findByText("No Attachment");
  await user.upload(input, pdf("copy.pdf"));
  const firstRow = screen.getByRole("row", { name: /copy.pdf/ });
  await user.upload(input, pdf("copy.pdf"));
  const rows = screen.getAllByRole("row", { name: /copy.pdf/ });
  expect(rows).toHaveLength(2);
  expect(rows[0]).toBe(firstRow);
  expect(requests).toHaveBeenCalledTimes(1);

  first.respond(new Response(null, { status: 415 }));
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  expect(within(firstRow).getByRole("alert")).toBeTruthy();
  second.respond(new Response(null, { status: 413 }));
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
  expect(screen.getAllByRole("row", { name: /copy.pdf/ })[0]).toBe(firstRow);
});

test("canEdit=false hides Attach and delete", () => {
  setup({ rows: [file], canEdit: false });
  expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
});

test("Show more appears only when more pages exist and requests the next page", async () => {
  const user = userEvent.setup();
  const onLoadMore = vi.fn();
  setup({ rows: [file], hasMore: true, onLoadMore });
  await user.click(screen.getByRole("button", { name: "Show more" }));
  expect(onLoadMore).toHaveBeenCalledTimes(1);
  cleanup();
  setup({ rows: [file] });
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

test("offers Show more on an empty page when the server has more records", async () => {
  const user = userEvent.setup();
  const onLoadMore = vi.fn();
  setup({ hasMore: true, onLoadMore });
  expect(screen.queryByText("No Attachment")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show more" }));
  expect(onLoadMore).toHaveBeenCalledOnce();
});

test("card renders no anchor for unsafe link URL", () => {
  const unsafeLink: AttachmentRow = {
    id: "a3",
    fileName: "javascript:alert(1)",
    size: 0,
    type: "link",
    linkUrl: "javascript:alert(1)",
    attachedBy: "Eve",
    createdTime: "Oct 3, 2026",
  };
  setup({ rows: [unsafeLink] });
  expect(screen.queryByRole("link")).toBeNull();
  const textElement = screen.getByText("javascript:alert(1)");
  expect(textElement.tagName).not.toBe("A");
});
