import { ConflictError, ValidationError } from "@crm/core/errors";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { startKiosk } from "@/modules/kiosks/run-api";
import { taskField } from "@/modules/tasks/test-metadata";
import { render } from "@/test/render";
import { BlueprintJobs } from "./blueprint-jobs";
import { BlueprintStrip } from "./record-blueprint";
import type { BlueprintStatus, OfferedTransition } from "./run-api";
import * as api from "./run-api";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api/client/hooks", () => ({
  useUsers: () => ({ data: [{ userId: "u1", name: "Ada", email: "ada@example.com" }] }),
  useUserNames: () => ({}),
  useRecord: () => ({ data: undefined }),
  useModule: () => ({
    data: {
      apiName: "Tasks",
      singularLabel: "Task",
      pluralLabel: "Tasks",
      layout: [],
      fields: [taskField("Subject", { label: "Subject", dataType: "text" })],
    },
  }),
}));
vi.mock("@/modules/kiosks/run-api", () => ({ startKiosk: vi.fn() }));
vi.mock("./run-api", () => ({
  fetchBlueprintStatus: vi.fn(),
  fetchBlueprintJobs: vi.fn(),
  sendTransition: vi.fn(),
  uploadTransitionFile: vi.fn(),
}));

const transition = (extra: Partial<OfferedTransition> = {}): OfferedTransition => ({
  id: "t1",
  name: "Start",
  color: "blue",
  description: "",
  to: { value: "Busy", label: "Busy" },
  form: [],
  draft: null,
  draftsAllowed: false,
  ...extra,
});
const status = (extra: Partial<BlueprintStatus> = {}): BlueprintStatus => ({
  blueprintId: "b1",
  name: "Task process",
  version: 2,
  field: "Status",
  state: { value: "Open", label: "Open" },
  since: "2026-12-01T09:00:00.000Z",
  continuous: false,
  transitions: [transition()],
  ...extra,
});
const form: OfferedTransition["form"] = [
  { kind: "message", id: "m", text: "Read this first" },
  {
    kind: "field",
    id: "f",
    field: "Subject",
    required: true,
    readOnly: false,
    value: null,
  },
  { kind: "note", id: "n", required: true },
  { kind: "attachment", id: "a", required: true },
  {
    kind: "checklist",
    id: "c",
    title: "Before",
    required: true,
    options: [
      { id: "1", label: "Read" },
      { id: "2", label: "Greet" },
    ],
  },
];
const head = { blueprintId: "b1", version: 2, from: "Open", transitionId: "t1" };
const moved = vi.fn();
const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const strip = (value: BlueprintStatus) =>
  wrap(
    <BlueprintStrip orgSlug="org" module="Tasks" recordId="r1" status={value} onMoved={moved} />,
  );

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it("takes a transition that asks for nothing with one click", async () => {
  vi.mocked(api.sendTransition).mockResolvedValue(null);
  strip(status());
  const region = screen.getByRole("region", { name: "Blueprint Task process" });
  expect(within(region).getByText("Open")).toBeTruthy();
  await userEvent.click(within(region).getByRole("button", { name: "Start" }));
  expect(api.sendTransition).toHaveBeenCalledWith("org", "Tasks", "r1", head);
  expect(moved).toHaveBeenCalledOnce();
});

it("says so when no transition is open to the member", () => {
  strip(status({ transitions: [] }));
  expect(screen.getByText("No transition is open to you at present.")).toBeTruthy();
});

it("goes on only with a complete form and uploads each file once", async () => {
  const user = userEvent.setup();
  strip(status({ transitions: [transition({ form, draftsAllowed: true })] }));
  await user.click(screen.getByRole("button", { name: "Start" }));
  const dialog = await screen.findByRole("dialog", { name: "Start" });
  const save = within(dialog).getByRole("button", { name: "Save" });
  expect(within(dialog).getByText("Read this first")).toBeTruthy();
  await user.click(save);
  expect(within(dialog).getAllByText("This field is required.")).toHaveLength(2);
  expect(within(dialog).getByText("Tick every entry of the checklist.")).toBeTruthy();
  expect(api.sendTransition).not.toHaveBeenCalled();

  await user.type(within(dialog).getByRole("textbox", { name: /Subject/ }), "Call");
  await user.type(within(dialog).getByRole("textbox", { name: /Note/ }), "Went well");
  await user.upload(within(dialog).getByLabelText(/Attachment/), new File(["x"], "a.txt"));
  await user.click(within(dialog).getByRole("checkbox", { name: "Read" }));
  await user.click(within(dialog).getByRole("checkbox", { name: "Greet" }));
  vi.mocked(api.uploadTransitionFile).mockResolvedValue("file-1");
  vi.mocked(api.sendTransition).mockRejectedValueOnce(
    new ValidationError({ Subject: ["Too short."], Other: ["Not this way."] }),
  );
  await user.click(save);
  expect(await within(dialog).findByText("Too short.")).toBeTruthy();
  expect(within(dialog).getByText("Not this way.")).toBeTruthy();

  vi.mocked(api.sendTransition).mockResolvedValue(null);
  await user.click(save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.uploadTransitionFile).toHaveBeenCalledOnce();
  expect(api.sendTransition).toHaveBeenLastCalledWith(
    "org",
    "Tasks",
    "r1",
    {
      ...head,
      values: { Subject: "Call" },
      note: "Went well",
      ticked: ["1", "2"],
      attachments: ["file-1"],
    },
    { draft: false },
  );
});

it("keeps an incomplete form as a draft and starts from the last one", async () => {
  const user = userEvent.setup();
  const offered = transition({
    form,
    draftsAllowed: true,
    draft: { note: "Half", ticked: ["1"], savedAt: "2026-12-01T10:00:00.000Z" },
  });
  vi.mocked(api.sendTransition).mockResolvedValue(status({ transitions: [offered] }));
  strip(status({ transitions: [offered] }));
  await user.click(screen.getByRole("button", { name: "Start (draft)" }));
  const dialog = await screen.findByRole("dialog", { name: "Start" });
  expect(within(dialog).getByRole("textbox", { name: /Note/ })).toHaveProperty("value", "Half");
  await user.click(within(dialog).getByRole("button", { name: "Save as Draft" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.sendTransition).toHaveBeenCalledWith(
    "org",
    "Tasks",
    "r1",
    { ...head, values: {}, note: "Half", ticked: ["1"] },
    { draft: true },
  );
  expect(api.uploadTransitionFile).not.toHaveBeenCalled();
});

it("opens the next form of a continuous process by itself", async () => {
  const note: OfferedTransition["form"] = [{ kind: "note", id: "n", required: false }];
  vi.mocked(api.sendTransition).mockResolvedValue(
    status({
      continuous: true,
      since: "2026-12-01T10:00:00.000Z",
      transitions: [transition({ id: "t2", name: "Finish", form: note })],
    }),
  );
  strip(status({ continuous: true }));
  await userEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByRole("dialog", { name: "Finish" })).toBeTruthy();
});

it("filters the waiting records and tells when one has moved on", async () => {
  const user = userEvent.setup();
  const job = (recordId: string, name: string, state: string) => ({
    module: "Tasks",
    recordId,
    name,
    owner: "u1",
    blueprintId: "b1",
    blueprint: "Task process",
    field: "Status",
    state: { value: state, label: state },
    since: "2026-12-01T09:00:00.000Z",
    transitions: [{ id: "t1", name: "Start", color: "blue" as const }],
  });
  vi.mocked(api.fetchBlueprintJobs).mockResolvedValue([
    job("r1", "First", "Open"),
    job("r2", "Second", "Busy"),
  ]);
  wrap(<BlueprintJobs orgSlug="org" onMoved={moved} />);
  const link = await screen.findByRole("link", { name: "First" });
  expect(link.getAttribute("href")).toBe("/crm/org/tab/Tasks/r1");
  await user.click(screen.getByRole("button", { name: "All" }));
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.queryByRole("link", { name: "Second" })).toBeNull();

  vi.mocked(api.fetchBlueprintStatus).mockResolvedValue(null);
  await user.click(screen.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(api.fetchBlueprintJobs).toHaveBeenCalledTimes(2));
  expect(api.sendTransition).not.toHaveBeenCalled();

  vi.mocked(api.fetchBlueprintStatus).mockResolvedValue(status());
  vi.mocked(api.sendTransition).mockRejectedValue(new ConflictError("Moved on."));
  await user.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByRole("link", { name: "First" })).toBeTruthy();
  expect(moved).not.toHaveBeenCalled();

  vi.mocked(api.sendTransition).mockResolvedValue(null);
  await user.click(screen.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(moved).toHaveBeenCalledOnce());
});

it("names the state in the language and leaves typed names alone", () => {
  const show = (state: BlueprintStatus["state"]) => {
    cleanup();
    wrap(
      <LanguageProvider language="tr">
        <BlueprintStrip
          orgSlug="org"
          module="Tasks"
          recordId="r1"
          status={status({ state })}
          onMoved={moved}
        />
      </LanguageProvider>,
    );
    return screen.getByTestId("blueprint-strip").textContent;
  };
  expect(show({ value: "", label: "-None-" })).toContain("-Yok-");
  expect(show({ value: "Not Started", label: "Not Started" })).toContain("Başlamadı");
  expect(show({ value: "Not Started", label: "Waiting" })).toContain("Waiting");
  expect(show({ value: "", label: "-None-" })).toContain("Task process");
});

it("asks for a kiosk and goes on once it was finished", async () => {
  vi.mocked(startKiosk).mockResolvedValue({
    run: { status: "finished", test: false, page: null, links: [], log: [], failure: null },
  } as never);
  vi.mocked(api.sendTransition).mockResolvedValue(null);
  const item = { kind: "kiosk", id: "k", kiosk: "k1", name: "Size", required: true } as const;
  strip(status({ transitions: [transition({ form: [{ ...item, finished: false }] })] }));
  await userEvent.click(screen.getByRole("button", { name: "Start" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Start" }));
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(dialog.getByText(/kiosk/i, { selector: "[role=alert]" })).toBeTruthy();
  expect(api.sendTransition).not.toHaveBeenCalled();
  await userEvent.click(dialog.getByRole("button", { name: "Open Size" }));
  expect(startKiosk).toHaveBeenCalledWith("org", {
    from: { kind: "blueprint", kiosk: "k1" },
    record: { module: "Tasks", recordId: "r1" },
    fresh: false,
  });
  const run = within(await screen.findByRole("dialog", { name: "Size" }));
  await userEvent.click(run.getByRole("button", { name: "Close" }));
  expect(await dialog.findByText("Completed")).toBeTruthy();
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.sendTransition).toHaveBeenCalledOnce());
});
