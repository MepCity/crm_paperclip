import { ValidationError } from "@crm/core/errors";
import type { FieldDefinition } from "@crm/core/records";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { SelectionBar } from "@/components/records/list/selection-bar";
import { LanguageProvider } from "@/i18n/client-provider";
import { MacroDialog } from "./macro-dialog";
import { MacroEditScreen } from "./macro-edit-screen";
import { MacroManageScreen } from "./macro-manage-screen";
import { MacroViewScreen } from "./macro-view-screen";
import type { MacroDetail, MacroPort, ShownMacro, ShownRun, ShownRunRecord } from "./port";
import { useMacroMenu } from "./use-macro-menu";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/",
}));
afterEach(() => {
  cleanup();
  push.mockReset();
  sessionStorage.clear();
});

const field = (apiName: string, label: string) =>
  ({
    apiName,
    label,
    type: "text",
    readOnly: false,
    required: false,
  }) as unknown as FieldDefinition;
const macro: ShownMacro = {
  id: "m1",
  module: "Leads",
  name: "Follow up",
  description: "",
  createdAt: "2026-12-24T08:00:00.000Z",
  modifiedAt: "2026-12-24T08:00:00.000Z",
  createdBy: "Ada",
  creatorLeft: false,
  isMine: true,
  isShared: false,
  canDelete: true,
};
const detail: MacroDetail = {
  ...macro,
  steps: [
    { kind: "email", problem: "no_mailbox", templateName: "Welcome" },
    { kind: "field_update", problem: "no_field", field: null, value: null, isValueHidden: false },
    {
      kind: "create_task",
      problem: null,
      subject: "Call",
      dueInDays: 2,
      dueUnit: "days",
      remind: null,
      owner: null,
      priority: null,
      status: null,
      priorityValue: "High",
      statusValue: null,
      description: "",
    },
  ],
  input: null,
};
const run: ShownRun = {
  id: "r1",
  module: "Leads",
  macroName: "Follow up",
  status: "done",
  stopReason: null,
  createdAt: "2026-12-24T09:00:00.000Z",
  hasMacro: true,
  kinds: ["email", "field_update", "create_task"],
  counts: { total: 2, waiting: 0, done: 1, withProblems: 1 },
} as ShownRun;
const rows: ShownRunRecord[] = [
  {
    position: 1,
    record: { id: "7", name: "Grace" },
    settled: true,
    results: [
      { state: "done", reason: null },
      { state: "refused", reason: "locked" },
      { state: "done", reason: null },
    ],
    mail: { state: "queued", reason: null },
  },
  {
    position: 2,
    record: null,
    settled: true,
    results: [
      { state: "refused", reason: "not_visible" },
      { state: "refused", reason: "not_visible" },
      { state: "refused", reason: "not_visible" },
    ],
    mail: null,
  },
] as ShownRunRecord[];

const picklist = (apiName: string, ...values: string[]) =>
  ({
    ...field(apiName, apiName),
    picklist: values.map((value) => ({ storedValue: value, displayValue: value })),
  }) as unknown as FieldDefinition;
function fakePort(given: Partial<MacroPort> = {}) {
  return {
    list: vi.fn(async () => ({ data: [macro], canCreate: true, hasRuns: false })),
    runs: vi.fn(async () => []),
    get: vi.fn(async () => detail),
    choices: vi.fn(async () => ({
      hasEmail: true,
      fields: [field("Designation", "Title"), field("City", "City")],
      taskFields: [
        picklist("Priority", "High", "Normal"),
        picklist("Status", "Not Started", "In Progress"),
      ],
      emailTemplates: [
        { id: "t1", name: "Welcome", folderId: "f1" },
        { id: "t2", name: "Goodbye", folderId: null },
      ],
      emailFolders: [
        { id: "f1", name: "Sales" },
        { id: "f2", name: "Empty" },
      ],
      users: [{ id: "u2", name: "Bob" }],
      roles: [],
      groups: [],
    })),
    create: vi.fn(async (_: unknown) => ({ id: "m2" })),
    update: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    start: vi.fn(async () => ({ id: "r1" })),
    run: vi.fn(async () => run),
    stop: vi.fn(async () => ({ ...run, status: "stopped", stopReason: "person" })),
    records: vi.fn(async () => ({ data: rows, next: null })),
    ...given,
  };
}
type Given = Partial<MacroPort>;
type Props = { orgSlug: string; module: string; port: MacroPort };
function show(
  screenOf: (props: Props) => ReactNode,
  given: Given = {},
  language: "en" | "tr" = "en",
) {
  const port = fakePort(given);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider language={language}>
        {screenOf({ orgSlug: "acme", module: "Leads", port: port as unknown as MacroPort })}
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { port, user: userEvent.setup() };
}
const window_ = (props: Props, onDone?: () => void) => (
  <MacroDialog
    {...props}
    recordIds={["7", "8"]}
    show={{ macro: "m1" }}
    onDone={onDone}
    onClose={() => {}}
  />
);

it("reviews a macro before it runs, and shows what became of each record", async () => {
  let asked = 0;
  const onDone = vi.fn();
  const { port, user } = show((props) => window_(props, onDone), {
    run: vi.fn(async () => (asked++ ? run : { ...run, status: "running" as const })),
  });
  const steps = await screen.findByRole("list", { name: "What the macro does" });
  expect(steps.textContent).toContain("Send the e-mail “Welcome”");
  expect(steps.textContent).toContain("You have no connected mail account");
  expect(steps.textContent).toContain("Update a field you cannot see");
  expect(steps.textContent).toContain(
    "For the owner of the record · 2 days after the macro is run · High",
  );
  screen.getByText("Records it runs on: 2");
  expect(port.start).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Run" }));
  expect(port.start).toHaveBeenCalledWith("m1", ["7", "8"]);
  await screen.findByRole("button", { name: "Stop" });
  expect(onDone).not.toHaveBeenCalled();
  await screen.findByText("Follow up: Finished", {}, { timeout: 4_000 });
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  const grace = screen.getByRole("row", { name: /Grace/ }).textContent;
  expect(grace).toContain("Send Email: Waiting to be sent");
  expect(grace).toContain("Update Field: The record is locked");
  expect(grace).toContain("Add Task: Done");
  screen.getByRole("row", { name: /Hidden or deleted record/ });
});

it("tells the page once that a run is over, also when the page draws again for it", async () => {
  let asked = 0;
  let told = 0;
  // As the record page does: it reads the record again and hands down a new function.
  function Page(props: Props) {
    const [, draw] = useState(0);
    const onDone = () => {
      if (++told < 20) draw(told);
    };
    return <MacroDialog {...props} show={{ run: "r1" }} onDone={onDone} onClose={() => {}} />;
  }
  show((props) => <Page {...props} />, {
    run: async () => (asked++ ? run : { ...run, status: "running" as const }),
  });
  await screen.findByText("Follow up: Finished", {}, { timeout: 4_000 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(told).toBe(1);
});

it("keeps every opened page of the results up to date until the run is over", async () => {
  let isOver = false;
  const row = (position: number): ShownRunRecord =>
    ({
      position,
      record: { id: `${position}`, name: `Lead ${position}` },
      settled: isOver,
      results: [null, null, isOver ? { state: "done" } : null],
      mail: null,
    }) as ShownRunRecord;
  const { user } = show(
    (props) => <MacroDialog {...props} show={{ run: "r1" }} onClose={() => {}} />,
    {
      run: vi.fn(async () => (isOver ? run : { ...run, status: "running" as const })),
      records: vi.fn(async (_: string, after: number) =>
        after ? { data: [row(3), row(4)], next: null } : { data: [row(1), row(2)], next: 2 },
      ),
    },
  );
  await user.click(await screen.findByRole("button", { name: "Show more" }));
  await screen.findByRole("row", { name: /Lead 4 Waiting/ });
  isOver = true;
  await screen.findByRole("row", { name: /Lead 4.*Add Task: Done/ }, { timeout: 4_000 });
  expect(screen.getAllByRole("row", { name: /^Lead/ })).toHaveLength(4);
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("says why a run was refused", async () => {
  const { user } = show(window_, {
    start: vi.fn(async () => {
      throw new ValidationError({ ids: ["A macro runs on at most 500 records at once."] });
    }),
  });
  await screen.findByRole("list", { name: "What the macro does" });
  await user.click(screen.getByRole("button", { name: "Run" }));
  expect((await screen.findByRole("alert")).textContent).toContain("at most 500");
});

it("does not run a macro of which nothing can be done", async () => {
  show(window_, {
    get: vi.fn(async () => ({ ...detail, isMine: false, steps: detail.steps.slice(0, 2) })),
  });
  await screen.findByText(/runs with your rights/);
  const button = screen.getByRole("button", { name: "Run" });
  expect(button.hasAttribute("disabled")).toBe(true);
});

it("makes a macro on a page of its own, with the defaults of a task, and shares it", async () => {
  const { port, user } = show((props) => <MacroEditScreen {...props} />);
  await user.click(await screen.findByRole("button", { name: "Create" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe("Enter a name.Add at least one action."),
  );
  await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Welcome call");

  const card = screen.getByRole("region", { name: "Add Task" });
  await user.click(within(card).getByRole("button", { name: "Configure" }));
  const task = screen.getByRole("dialog", { name: "Create Task" });
  const chosen = (name: string) =>
    (within(task).getByRole("combobox", { name }) as HTMLSelectElement).selectedOptions[0]
      ?.textContent;
  expect((within(task).getByLabelText("Due date: amount") as HTMLInputElement).value).toBe("2");
  expect(chosen("Due date: unit")).toBe("Days");
  expect(chosen("Status")).toBe("In Progress");
  expect(chosen("Priority")).toBe("Normal");
  expect(chosen("Assign To")).toBe("Record Owner");
  const notify = within(task).getByRole<HTMLInputElement>("checkbox", { name: "Notify Assignee" });
  expect(notify.checked).toBe(false);
  await user.click(notify);
  await user.click(within(task).getByRole("button", { name: "Add" }));
  expect(within(task).getByRole("alert").textContent).toBe("Enter a subject for each task.");
  await user.type(within(task).getByRole("textbox", { name: /^Subject/ }), "Call");
  await user.selectOptions(within(task).getByLabelText("Due date: unit"), "Months");
  await user.click(within(task).getByRole("checkbox", { name: "Reminder" }));
  expect(chosen("Reminder day")).toBe("Same day as the due date");
  expect(chosen("Alert Mode")).toBe("Email");
  await user.click(within(task).getByRole("button", { name: "Add" }));
  within(card).getByRole("row", { name: /Call 2 months after the macro is run Normal/ });

  await user.click(screen.getByRole("checkbox", { name: "Allow other users to use this macro." }));
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "All Users" }).checked).toBe(true);
  vi.mocked(port.create).mockRejectedValueOnce(
    new ValidationError({ "actions.0": ["Check the owner, the status and the priority."] }),
  );
  await user.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "Add Task: Check the owner, the status and the priority.",
    ),
  );
  await user.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/crm/acme/settings/macro?module=Leads"));
  expect(port.create).toHaveBeenLastCalledWith({
    name: "Welcome call",
    description: "",
    visibility: "public",
    shares: [],
    actions: [
      {
        kind: "create_task",
        subject: "Call",
        dueInDays: 2,
        dueUnit: "months",
        remind: { daysBefore: 0, time: "00:00", by: "EMAIL" },
        priority: "Normal",
        status: "In Progress",
        ownerId: null,
        notifyAssignee: true,
        description: "",
      },
    ],
  });
});

it("changes a macro: its template by folder, its fields and its tasks", async () => {
  const task = {
    kind: "create_task" as const,
    subject: "Call",
    dueInDays: null,
    priority: null,
    status: null,
    ownerId: null,
    description: "",
  };
  const { port, user } = show((props) => <MacroEditScreen {...props} id="m1" />, {
    get: vi.fn(async () => ({
      ...detail,
      input: {
        actions: [
          { kind: "email" as const, templateId: "t1" },
          { kind: "field_update" as const, field: "City", value: "Bursa" },
          task,
        ],
        visibility: "private" as const,
        shares: [],
      },
    })),
  });
  await user.click(await screen.findByRole("button", { name: "Change template" }));
  const dialog = screen.getByRole("dialog", { name: "Choose Template" });
  await user.selectOptions(within(dialog).getByRole("combobox"), "Empty");
  within(dialog).getByText("There are no email templates in this folder");
  await user.selectOptions(within(dialog).getByRole("combobox"), "All Templates");
  await user.type(within(dialog).getByRole("textbox", { name: "Search Templates" }), "good");
  expect(within(dialog).queryByRole("button", { name: "Welcome" })).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: "Goodbye" }));

  await user.click(screen.getByRole("button", { name: "Add a field" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Field 2" }), "City");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert").textContent).toBe("Choose each field only once.");
  await user.click(screen.getByRole("button", { name: "Remove field 1" }));

  await user.click(screen.getByRole("button", { name: "Actions for the task Call" }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
  const editor = screen.getByRole("dialog", { name: "Edit Task" });
  await user.type(within(editor).getByRole("textbox", { name: /^Subject/ }), " back");
  await user.click(within(editor).getByRole("button", { name: "Save" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith("/crm/acme/settings/macro/m1?module=Leads"),
  );
  expect(port.update).toHaveBeenCalledWith(
    "m1",
    expect.objectContaining({
      name: "Follow up",
      actions: [
        { kind: "email", templateId: "t2" },
        { kind: "field_update", field: "City", value: null },
        { ...task, subject: "Call back" },
      ],
    }),
  );
});

it("saves a stored macro as it was, and asks before changes are dropped", async () => {
  const input = {
    actions: [
      { kind: "email" as const, templateId: "gone" },
      { kind: "field_update" as const, field: "Secret", value: "x" },
      {
        kind: "create_task" as const,
        subject: "Call",
        dueInDays: -3,
        remind: { daysBefore: 5, time: "08:30", by: "POPUP" as const },
        priority: "Removed",
        status: null,
        ownerId: "left",
        description: "Two\nlines",
      },
    ],
    visibility: "shared" as const,
    shares: [{ type: "role" as const, id: "r9", name: "Sales" }],
  };
  const { port, user } = show((props) => <MacroEditScreen {...props} id="m1" />, {
    get: vi.fn(async () => ({ ...detail, description: "About", input })),
  });
  const name = await screen.findByRole("textbox", { name: "Name" });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(push).toHaveBeenCalledOnce());
  expect(port.update).toHaveBeenCalledWith("m1", {
    name: "Follow up",
    description: "About",
    ...input,
    shares: [{ type: "role", id: "r9" }],
  });
  cleanup();
  push.mockReset();
  show((props) => <MacroEditScreen {...props} id="m1" />, {
    get: vi.fn(async () => ({ ...detail, input })),
  });
  expect(name.isConnected).toBe(false);
  await user.type(await screen.findByRole("textbox", { name: "Name" }), " 2");
  const cancel = screen.getByRole("button", { name: "Cancel" });
  await user.click(cancel);
  await user.click(await screen.findByRole("button", { name: "Stay Here" }));
  expect(push).not.toHaveBeenCalled();
  await user.click(cancel);
  await user.click(await screen.findByRole("button", { name: "Yes, Leave Page" }));
  await waitFor(() => expect(push).toHaveBeenCalledOnce());
});

it("lists the macros by who made them, and one's runs, and lets a reader change nothing", async () => {
  const { user } = show(
    (props) => <MacroManageScreen {...props} />,
    {
      list: vi.fn(async () => ({
        data: [{ ...macro, isMine: false, canDelete: false }],
        canCreate: false,
        hasRuns: true,
      })),
      runs: vi.fn(async () => [run]),
      run: vi.fn(async () => ({
        ...run,
        status: "stopped" as const,
        stopReason: "module_closed" as const,
      })),
    },
    "tr",
  );
  const shared = await screen.findByRole("region", { name: "Benimle paylaşılanlar" });
  within(shared).getByRole("row", { name: /Follow up - Ada/ });
  expect(screen.queryByRole("region", { name: "Tarafımdan oluşturuldu" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Makro Oluştur" })).toBeNull();
  expect(screen.queryByRole("button", { name: /için eylemler/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /kayıt: 2/ }));
  await screen.findByText("Bu modülü artık açamıyorsunuz.");
  screen.getByText("Alan Güncelle: Kayıt kilitli");
});

it("deletes after a question, from the list and from the page of the macro", async () => {
  const { port, user } = show((props) => <MacroManageScreen {...props} />);
  await user.click(await screen.findByRole("button", { name: "Actions for Follow up" }));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  const question = screen.getByRole("alertdialog");
  expect(question.textContent).toContain("Are you sure you want to delete “Follow up”?");
  vi.mocked(port.remove).mockRejectedValueOnce(new Error("offline"));
  await user.click(within(question).getByRole("button", { name: "Yes, Delete It" }));
  await within(question).findByText("That did not work. Try again.");
  await user.click(within(question).getByRole("button", { name: "Yes, Delete It" }));
  await screen.findByText(/There are no macros yet/);
  expect(port.remove).toHaveBeenLastCalledWith("m1");
  cleanup();

  const view = show((props) => <MacroViewScreen {...props} id="m1" />);
  const tasks = await screen.findByRole("region", { name: "Tasks" });
  within(tasks).getByRole("row", { name: /Call.*2 days after the macro is run High/ });
  await view.user.click(screen.getByRole("button", { name: "Edit" }));
  expect(push).toHaveBeenLastCalledWith("/crm/acme/settings/macro/m1/edit?module=Leads");
  await view.user.click(screen.getByRole("button", { name: "Delete" }));
  await view.user.click(screen.getByRole("button", { name: "Yes, Delete It" }));
  await waitFor(() =>
    expect(push).toHaveBeenLastCalledWith("/crm/acme/settings/macro?module=Leads"),
  );
});

it("lists the macros under Run Macro, and creates and manages from there", async () => {
  const answers = { data: [macro], canCreate: true, hasRuns: false };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(answers)),
  );
  const onRun = vi.fn();
  function Bar({ count }: { count: number }) {
    const rows = useMacroMenu({
      orgSlug: "acme",
      module: "Leads",
      isNeeded: count > 0,
      onRun,
    });
    const submenu = rows("Leads");
    return (
      <SelectionBar
        selectedCount={count}
        onClear={() => {}}
        actions={[{ id: "run-macro", label: "Run Macro", submenu, onAction: () => {} }]}
      />
    );
  }
  const draw = () => show(() => <Bar count={1} />).user;
  const open = async (user: ReturnType<typeof draw>) => {
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Run Macro" }));
    return screen.findByRole("menu", { name: "Run Macro" });
  };
  let user = draw();
  const menu = await open(user);
  await within(menu).findByRole("menuitem", { name: "Follow up" });
  expect(
    within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["Follow up", "Create Macro", "Manage Macros"]);
  await user.click(within(menu).getByRole("menuitem", { name: "Follow up" }));
  expect(onRun).toHaveBeenCalledWith("m1");
  cleanup();

  answers.data = [];
  user = draw();
  const empty = await open(user);
  await within(empty).findByRole("menuitem", { name: "Create Macro" });
  expect(within(empty).getAllByRole("menuitem")).toHaveLength(1);
  await user.click(within(empty).getByRole("menuitem", { name: "Create Macro" }));
  expect(push).toHaveBeenCalledWith("/crm/acme/settings/macro/create?module=Leads");
  vi.unstubAllGlobals();
});
