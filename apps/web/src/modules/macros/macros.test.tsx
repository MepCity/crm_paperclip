import { ValidationError } from "@crm/core/errors";
import type { FieldDefinition } from "@crm/core/records";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { MacroDialog } from "./macro-dialog";
import type { MacroDetail, MacroPort, ShownMacro, ShownRun, ShownRunRecord } from "./port";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));
afterEach(cleanup);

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

function open(given: Partial<MacroPort> = {}, language: "en" | "tr" = "en") {
  const port = {
    list: vi.fn(async () => ({ data: [macro], canCreate: true })),
    runs: vi.fn(async () => []),
    get: vi.fn(async () => detail),
    choices: vi.fn(async () => ({
      hasEmail: true,
      fields: [field("Designation", "Title"), field("City", "City")],
      taskFields: [],
      emailTemplates: [{ id: "t1", name: "Welcome" }],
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
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider language={language}>
        <MacroDialog
          orgSlug="acme"
          module="Leads"
          recordIds={["7", "8"]}
          port={port as unknown as MacroPort}
          onDone={onDone}
          onClose={() => {}}
        />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { port, onDone, user: userEvent.setup() };
}

it("reviews a macro before it runs, and shows what became of each record", async () => {
  let asked = 0;
  const { port, onDone, user } = open({
    run: vi.fn(async () => (asked++ ? run : { ...run, status: "running" as const })),
  });
  await user.click(await screen.findByRole("button", { name: /^Follow up/ }));
  const steps = await screen.findByRole("list", { name: "What the macro does" });
  expect(steps.textContent).toContain("Send the e-mail “Welcome”");
  expect(steps.textContent).toContain("You have no connected mail account");
  expect(steps.textContent).toContain("Update a field you cannot see");
  expect(steps.textContent).toContain("For the owner of the record · Days until due: 2 · High");
  screen.getByText("Records it runs on: 2");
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
  const port = {
    list: async () => ({ data: [macro], canCreate: true }),
    runs: async () => [run],
    run: async () => (asked++ ? run : { ...run, status: "running" as const }),
    records: async () => ({ data: rows, next: null }),
  } as unknown as MacroPort;
  let told = 0;
  // As the record page does: it reads the record again and hands down a new function.
  function Page() {
    const [, draw] = useState(0);
    const onDone = () => {
      if (++told < 20) draw(told);
    };
    return (
      <MacroDialog
        orgSlug="acme"
        module="Leads"
        recordIds={["7"]}
        port={port}
        onDone={onDone}
        onClose={() => {}}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider language="en">
        <Page />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /records: 2/i }));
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
  const { user } = open({
    runs: vi.fn(async () => [run]),
    run: vi.fn(async () => (isOver ? run : { ...run, status: "running" as const })),
    records: vi.fn(async (_: string, after: number) =>
      after ? { data: [row(3), row(4)], next: null } : { data: [row(1), row(2)], next: 2 },
    ),
  });
  await user.click(await screen.findByRole("button", { name: /records: 2/i }));
  await user.click(await screen.findByRole("button", { name: "Show more" }));
  await screen.findByRole("row", { name: /Lead 4 Waiting/ });
  isOver = true;
  await screen.findByRole("row", { name: /Lead 4.*Add Task: Done/ }, { timeout: 4_000 });
  expect(screen.getAllByRole("row", { name: /^Lead/ })).toHaveLength(4);
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("does not run a macro of which nothing can be done", async () => {
  const { user } = open({
    get: vi.fn(async () => ({ ...detail, isMine: false, steps: detail.steps.slice(0, 2) })),
  });
  await user.click(await screen.findByRole("button", { name: /^Follow up/ }));
  const button = await screen.findByRole("button", { name: "Run" });
  expect(button.hasAttribute("disabled")).toBe(true);
  screen.getByText(/runs with your rights/);
});

it("makes a macro and shares it with everybody, and shows what the server refuses", async () => {
  const { port, user } = open({ list: vi.fn(async () => ({ data: [], canCreate: true })) });
  await screen.findByText(/There are no macros yet/);
  await user.click(screen.getByRole("button", { name: "Create Macro" }));
  await user.click(await screen.findByRole("button", { name: "Create" }));
  expect(screen.getByRole("alert").textContent).toContain("Enter a name.");
  expect(screen.getByRole("alert").textContent).toContain("Add at least one action.");
  await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Welcome call");
  for (let index = 0; index < 3; index++)
    await user.click(screen.getByRole("button", { name: "Add a task" }));
  expect(screen.queryByRole("button", { name: "Add a task" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Remove Add Task 3" }));
  await user.click(screen.getByRole("button", { name: "Remove Add Task 2" }));
  const one = screen.getByRole("group", { name: "Add Task 1" });
  await user.click(screen.getByRole("button", { name: "Create" }));
  expect(screen.getByRole("alert").textContent).toBe("Enter a subject for each task.");
  await user.type(within(one).getByRole("textbox", { name: /Subject/ }), "Call");
  await user.click(screen.getByRole("checkbox", { name: "Allow other users to use this macro." }));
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
  await waitFor(() => expect(port.get).toHaveBeenCalledWith("m2"));
  expect(port.create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: "Welcome call",
      visibility: "public",
      shares: [],
      actions: [expect.objectContaining({ kind: "create_task", subject: "Call" })],
    }),
  );
});

it("lets a reader run but neither change nor create, in Turkish", async () => {
  const { user } = open(
    {
      list: vi.fn(async () => ({
        data: [{ ...macro, isMine: false, canDelete: false }],
        canCreate: false,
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
  await screen.findByRole("dialog", { name: "Makro Çalıştır" });
  await screen.findByText("Oluşturan: Ada");
  for (const name of [/düzenle/, /sil/, "Makro Oluştur"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  await user.click(screen.getByRole("button", { name: /kayıt: 2/ }));
  await screen.findByText("Bu modülü artık açamıyorsunuz.");
  screen.getByText("Alan Güncelle: Kayıt kilitli");
});

it("deletes after a question", async () => {
  const { port, user } = open();
  await user.click(await screen.findByRole("button", { name: "Delete Follow up" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(port.remove).toHaveBeenCalledWith("m1"));
});
