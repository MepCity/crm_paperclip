// @vitest-environment jsdom
import type { FieldDefinition, FieldValue, RecordFile } from "@crm/core/records";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { uploadFile } from "@/lib/api/client/upload";
import { render } from "@/test/render";
import { FieldValueView } from "../detail/field-value";
import { RecordPortrait } from "./file-list";
import { FilesInput } from "./files-input";
import { RecordFilesProvider, SubformFilesProvider } from "./record-files-context";

vi.mock("@/lib/api/client/upload", () => ({ uploadFile: vi.fn() }));
const upload = vi.mocked(uploadFile);
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:picture");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  upload.mockReset();
  vi.unstubAllGlobals();
});

const field = (dataType: "imageupload" | "fileupload", maxFiles: number): FieldDefinition => ({
  ...{ apiName: "Files", label: "Files", dataType, acceptsJsonArray: true },
  ...{ required: false, readOnly: false, unique: false, massUpdate: false, upload: { maxFiles } },
  views: { view: true, create: true, edit: true, quickCreate: false },
});
const stored = (id: string, type = "application/pdf"): RecordFile => ({
  ...{ id, name: `${id}.pdf`, size: 2000, type },
});
const picked = (name: string, type = "application/pdf") => new File(["x"], name, { type });

let current: FieldValue = null;
function Input({ of, start = null }: { of: FieldDefinition; start?: FieldValue }) {
  const [value, setValue] = useState<FieldValue>(start);
  current = value;
  return <FilesInput id="files" field={of} value={value} onChange={setValue} />;
}
const show = (children: React.ReactNode, recordId?: string, draftId?: string) =>
  render(
    <ApiProvider orgSlug="acme" service={{} as ClientRecordService}>
      <RecordFilesProvider module="Deals" recordId={recordId} draftId={draftId}>
        {children}
      </RecordFilesProvider>
    </ApiProvider>,
  );
const pick = (...files: File[]) =>
  fireEvent.change(document.querySelector("[data-files-picker]") as HTMLInputElement, {
    target: { files },
  });

test("uploads at once, holds the form back until it is done and keeps the server's file", async () => {
  let finish = (_: unknown) => {};
  upload.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  const of = field("fileupload", 2);
  show(<Input of={of} />);
  pick(picked("offer.pdf"));
  expect(screen.getByRole("status").textContent).toBe("offer.pdf (0%)");
  const errors = () => validateRecordForm([of], { Files: current }, () => "Files");
  expect(errors()).toEqual({ Files: "Wait until the files of Files are uploaded." });
  expect(upload.mock.calls[0]?.[1]).toBe("/crm/v2.2/Deals/actions/upload_file?field=Files");
  await act(async () => finish({ data: [stored("a")] }));
  expect(current).toEqual([stored("a")]);
  expect(errors()).toEqual({});
});

test("changes the order, takes files out and stops at the limit", async () => {
  upload.mockImplementation(async (_org, _path, file) => ({ data: [stored(file.name)] }));
  show(<Input of={field("fileupload", 3)} start={[stored("a"), stored("b")]} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Move b.pdf forward" }));
  expect(current).toEqual([stored("b"), stored("a")]);
  await act(async () => pick(picked("c"), picked("d")));
  expect(current).toEqual([stored("b"), stored("a"), stored("c")]);
  expect(screen.getByRole("alert").textContent).toBe("This field holds at most 3 files.");
  expect(screen.queryByRole("button", { name: "Add to Files" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Remove a.pdf" }));
  expect(current).toEqual([stored("b"), stored("c")]);
});

test("takes only pictures into an image field and tells why an upload failed", async () => {
  upload.mockRejectedValue(new Error("This file type is not allowed."));
  show(<Input of={field("imageupload", 3)} />);
  pick(picked("a.pdf"));
  expect(screen.getByRole("alert").textContent).toBe("Choose a JPG, PNG or GIF image.");
  expect(upload).not.toHaveBeenCalled();
  await act(async () => pick(picked("a.png", "image/png")));
  expect(screen.getByRole("alert").textContent).toBe("a.png: This file type is not allowed.");
  expect(current).toBeNull();
});

test("forgets an upload that was left, and names the column of a subform", async () => {
  upload.mockImplementation(() => new Promise(() => {}));
  const of = field("fileupload", 1);
  show(
    <SubformFilesProvider name="Costs">
      <Input of={of} />
    </SubformFilesProvider>,
  );
  pick(picked("a.pdf"));
  expect(upload.mock.calls[0]?.[1]).toBe("/crm/v2.2/Deals/actions/upload_file?field=Costs.Files");
  const left = current;
  cleanup();
  expect(upload.mock.calls[0]?.[3]?.signal?.aborted).toBe(true);
  show(<Input of={of} start={left} />);
  await waitFor(() => expect(current).toBeNull());
});

test("shows the pictures of a record, opens one large and downloads other files", async () => {
  const fetched = vi.fn(async (_path: string) => new Response("bytes"));
  vi.stubGlobal("fetch", fetched);
  const view = (dataType: "imageupload" | "fileupload", file: RecordFile) => (
    <FieldValueView
      field={field(dataType, 2)}
      value={[file]}
      format={{ locale: "en-US", timeZone: "UTC" }}
    />
  );
  show(
    <>
      {view("imageupload", { ...stored("p1", "image/png"), name: "front.png" })}
      {view("fileupload", stored("f1"))}
    </>,
    "77",
  );
  const picture = await screen.findByRole("button", { name: "Open front.png" });
  await waitFor(() =>
    expect(picture.querySelector("img")?.getAttribute("src")).toBe("blob:picture"),
  );
  expect(fetched.mock.calls.map(([path]) => path)).toEqual(["/crm/v2.2/Deals/77/files/p1"]);
  const user = userEvent.setup();
  await user.click(picture);
  expect(within(screen.getByRole("dialog")).getByRole("img", { name: "front.png" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Close" }));
  await user.click(screen.getByRole("button", { name: "Download f1.pdf" }));
  await waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
  expect(fetched.mock.calls[1]?.[0]).toBe("/crm/v2.2/Deals/77/files/f1");
});

test("draws the picture of a record in its header and the icon without one", async () => {
  const fetched = vi.fn(async (_path: string) => new Response("bytes"));
  vi.stubGlobal("fetch", fetched);
  const portrait = (value: unknown) => (
    <RecordPortrait module="Contacts" recordId="77" value={value} fallback={<b>icon</b>} />
  );
  show(portrait([stored("p1", "image/png")]));
  await waitFor(() =>
    expect(document.querySelector("img")?.getAttribute("src")).toBe("blob:picture"),
  );
  expect(screen.queryByText("icon")).toBeNull();
  expect(fetched.mock.calls.map(([path]) => path)).toEqual(["/crm/v2.2/Contacts/77/files/p1"]);
  cleanup();
  show(portrait(null));
  expect(screen.getByText("icon")).toBeTruthy();
  expect(fetched).toHaveBeenCalledTimes(1);
});

test("reads a file that only a draft holds from the draft", async () => {
  const fetched = vi.fn(async (path: string) =>
    path.includes("/drafts/") ? new Response("bytes") : new Response("{}", { status: 404 }),
  );
  vi.stubGlobal("fetch", fetched);
  const user = userEvent.setup();
  const input = <Input of={field("fileupload", 2)} start={[stored("f1")]} />;
  const paths = () => fetched.mock.calls.map(([path]) => path);
  show(input, undefined, "d1");
  await user.click(screen.getByRole("button", { name: "Download f1.pdf" }));
  await waitFor(() => expect(paths()).toEqual(["/crm/v2.2/wizards/drafts/d1/files/f1"]));
  cleanup();
  fetched.mockClear();
  show(input, "77", "d1");
  await user.click(screen.getByRole("button", { name: "Download f1.pdf" }));
  await waitFor(() =>
    expect(paths()).toEqual([
      "/crm/v2.2/Deals/77/files/f1",
      "/crm/v2.2/wizards/drafts/d1/files/f1",
    ]),
  );
});
