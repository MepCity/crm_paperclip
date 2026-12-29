import type { RecordData, RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { RecordFormScreen } from "@/components/records/form/record-form-screen";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { loadedStore } from "../../../../../packages/core/src/records/fixture/open-store";
import { tasksScreenDefinition } from "./definition";
import { TASKS_FORM_INFORMATION_COLUMNS, tasksFormRules } from "./tasks-form-rules";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// The series question goes to the server directly, and there is none here: no task repeats.
vi.mock("@/components/records/series/use-series", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchSeries: async () => null,
}));

let counter = 0;
function harness(record?: RecordData, language: "en" | "tr" = "en") {
  const ctx = {
    orgId: `task-form-${++counter}`,
    orgSlug: "task-form",
    orgName: "Task Form",
    userId: "form-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx);
  const service = createClientRecordService(fixture, {
    listUsers: async () => [
      { userId: ctx.userId, name: "Form Author", email: "author@example.test" },
    ],
  });
  if (record) vi.spyOn(service, "get").mockResolvedValue(record);
  const navigate = vi.fn();
  render(
    <LanguageProvider language={language}>
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <RecordFormScreen
          currentUserId={ctx.userId}
          recordId={record?.id}
          config={{
            module: "Tasks",
            variant: tasksScreenDefinition.form.variant,
            inventoryChrome: true,
            rules: tasksFormRules,
            paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
            navigate,
          }}
        />
      </ApiProvider>
    </LanguageProvider>,
  );
  return { service, navigate, orgId: ctx.orgId };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("Task selectors sit in the same box as their lookups and open the existing lookup dialogs", async () => {
  harness();
  await screen.findByRole("heading", { name: "Create Task" });
  const user = userEvent.setup();
  for (const [label, selected] of [
    ["Contact Name", "Contact"],
    ["Related To", "Account"],
  ]) {
    const selector = screen.getByRole("button", { name: `${label} module` });
    expect(selector.textContent).toContain(selected);
    expect(
      selector
        .closest(".record-input-frame")
        ?.contains(screen.getByRole("textbox", { name: label })),
    ).toBe(true);
    expect(screen.getByRole("textbox", { name: label }).querySelector("button")).toBeNull();
    await user.click(screen.getByRole("button", { name: `Open ${label} lookup` }));
    const dialog = await screen.findByRole("dialog", { name: `Choose ${selected}` });
    expect(dialog).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: `Choose ${selected}` })).toBeNull(),
    );
  }
  expect(screen.queryByText("Create Form Views :")).toBeNull();
  expect(screen.queryByRole("button", { name: "Client Script" })).toBeNull();
});

test("edit preserves target modules and changing type clears the old record in the update", async () => {
  const { service, navigate } = harness({
    id: "task-1",
    fields: {
      Subject: "Call back",
      Who_Id: { module: "Leads", id: "lead-1", name: "Synthetic Lead" },
      What_Id: { module: "Deals", id: "deal-1", name: "Synthetic Deal" },
    },
  });
  const update = vi.spyOn(service, "update").mockResolvedValue({ id: "task-1", fields: {} });
  await screen.findByRole("heading", { name: "Edit Task" });
  const user = userEvent.setup();
  expect(screen.getByRole("button", { name: "Contact Name module" }).textContent).toContain("Lead");
  expect(screen.getByRole("button", { name: "Related To module" }).textContent).toContain("Deal");
  for (const [label, next] of [
    ["Contact Name", "Contact"],
    ["Related To", "Account"],
  ]) {
    await user.click(screen.getByRole("button", { name: `${label} module` }));
    await user.click(screen.getByRole("option", { name: next }));
    expect((screen.getByRole("textbox", { name: label }) as HTMLInputElement).value).toBe("");
  }
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("detail:task-1"));
  expect(update).toHaveBeenCalledWith(
    "Tasks",
    "task-1",
    expect.objectContaining({ Who_Id: null, What_Id: null }),
    {
      seen: {
        Who_Id: expect.objectContaining({ id: "lead-1", module: "Leads" }),
        What_Id: expect.objectContaining({ id: "deal-1", module: "Deals" }),
      },
    },
  );
});

test("Repeat stays editable despite its subdued off appearance", async () => {
  harness();
  await screen.findByRole("heading", { name: "Create Task" });
  const repeat = screen.getByRole("switch", { name: "Repeat" });
  expect(repeat.closest("[data-form-field]")?.hasAttribute("data-form-toggle-subdued")).toBe(true);
  expect(repeat.hasAttribute("disabled")).toBe(false);
  await userEvent.setup().click(repeat);
  expect(
    document
      .querySelector('[data-form-field="Recurring_Activity"] [data-switch-track]')
      ?.hasAttribute("data-selected"),
  ).toBe(true);
});

test("invalid repeat and reminder numbers prevent saving on the form and at the service", async () => {
  const { service, navigate } = harness();
  const create = vi.spyOn(service, "create");
  const user = userEvent.setup();
  const subject = await screen.findByRole("combobox", { name: "Subject" });
  await user.type(subject, "Recurring task");
  await user.type(screen.getByRole("textbox", { name: "Due Date" }), "26.01.2027");
  await user.click(screen.getByRole("switch", { name: "Repeat" }));
  const interval = screen.getByRole<HTMLInputElement>("textbox", { name: "Every how many days" });
  const save = screen.getByRole("button", { name: "Save" });
  const enter = async (input: HTMLInputElement, value: string) => {
    await user.clear(input);
    if (value) await user.type(input, value);
  };
  const invalidIntervals = ["-2", "0", "1.5", "", "100"];
  for (const value of invalidIntervals) {
    await enter(interval, value);
    await user.click(save);
    expect(interval.value).toBe(value);
    expect(interval.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Enter a whole number between 1 and 99.")).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  }
  await enter(interval, "2");
  await user.click(screen.getByRole("button", { name: /^Ends/ }));
  await user.click(screen.getByRole("option", { name: "After a number of times" }));
  const count = screen.getByRole<HTMLInputElement>("textbox", { name: "Number of times" });
  for (const value of ["0", "1000"]) {
    await enter(count, value);
    await user.click(save);
    expect(count.value).toBe(value);
    expect(screen.getByText("Enter a whole number between 1 and 999.")).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  }
  await enter(count, "3");

  await user.click(screen.getByRole("switch", { name: "Reminder" }));
  await user.click(screen.getByRole("button", { name: /^Remind\b/ }));
  await user.click(screen.getByRole("option", { name: "2 days before" }));
  const time = screen.getByRole<HTMLInputElement>("textbox", { name: "Time" });
  await enter(time, "25:00");
  await user.click(save);
  expect(time.value).toBe("25:00");
  expect(time.getAttribute("aria-invalid")).toBe("true");
  expect(create).not.toHaveBeenCalled();
  await enter(time, "14:30");
  await user.click(save);
  await waitFor(() => expect(navigate).toHaveBeenCalled());
  expect(create.mock.calls[0]?.[1]).toMatchObject({
    Recurring_Activity: { RRULE: "FREQ=DAILY;INTERVAL=2;COUNT=3" },
    Remind_At: { ALARM: expect.stringContaining("TRIGGER=-P2D;TIME=14:30") },
  });

  for (const value of ["-2", "0", "1.5", "", "abc"]) {
    await expect(
      service.create("Tasks", {
        Subject: "Invalid repeat",
        Due_Date: "2027-01-26",
        Recurring_Activity: { RRULE: `FREQ=DAILY;INTERVAL=${value}` },
      }),
    ).rejects.toMatchObject({
      fieldErrors: { Recurring_Activity: ["Enter a valid repeat rule."] },
    });
  }
  await expect(
    service.create("Tasks", {
      Subject: "Invalid count",
      Due_Date: "2027-01-26",
      Recurring_Activity: { RRULE: "FREQ=DAILY;INTERVAL=2;COUNT=0" },
    }),
  ).rejects.toMatchObject({ fieldErrors: { Recurring_Activity: ["Enter a valid repeat rule."] } });
  await expect(
    service.create("Tasks", {
      Subject: "Invalid reminder",
      Due_Date: "2027-01-26",
      Remind_At: { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P2D;TIME=25:00" },
    }),
  ).rejects.toMatchObject({ fieldErrors: { Remind_At: ["Enter a valid reminder."] } });
});

const storedRepeat = { RRULE: "FREQ=DAILY;INTERVAL=100;COUNT=1000" };
const storedReminder = { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=9:00" };

test("the service keeps legacy repeat and reminder values through an edit", async () => {
  const { service, orgId } = harness();
  const { id } = await service.create("Tasks", {
    Subject: "Legacy task",
    Due_Date: "2027-01-26",
    Recurring_Activity: storedRepeat,
  });
  // As it was stored before the hour of a new reminder got its zero.
  const rows = loadedStore(orgId)?.modules.get("Tasks")?.records;
  const row = rows?.get(id);
  if (!rows || !row) throw new Error("no task");
  rows.set(id, { ...row, fields: { ...row.fields, Remind_At: storedReminder } });
  const edits: RecordInput[] = [{ Subject: "Updated task" }, { Remind_At: storedReminder }];
  for (const edit of edits)
    expect((await service.update("Tasks", id, edit)).fields).toMatchObject({
      Recurring_Activity: storedRepeat,
      Remind_At: storedReminder,
    });
});

test("a task form shows legacy repeat and reminder values and saves an unrelated edit", async () => {
  const record = {
    id: "legacy-task",
    fields: {
      Subject: "Legacy task",
      Due_Date: "2027-01-26",
      Recurring_Activity: storedRepeat,
      Remind_At: storedReminder,
    },
  };
  const { service, navigate } = harness(record);
  const update = vi.spyOn(service, "update").mockResolvedValue(record);
  await screen.findByRole("heading", { name: "Edit Task" });
  for (const [label, value] of [
    ["Every how many days", "100"],
    ["Number of times", "1000"],
    ["Time", "09:00"],
  ]) {
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: label });
    expect(input.value).toBe(value);
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
  }
  const user = userEvent.setup();
  await user.type(screen.getByRole("combobox", { name: "Subject" }), " updated");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalled());
  expect(update.mock.calls[0]?.[2]).toEqual({ Subject: "Legacy task updated" });
});

test("save focuses the required subject without opening suggestions", async () => {
  const { service } = harness();
  const create = vi.spyOn(service, "create");
  const user = userEvent.setup();
  const subject = await screen.findByRole("combobox", { name: "Subject" });
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Subject cannot be empty.")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(subject));
  expect(subject.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(create).not.toHaveBeenCalled();

  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("option", { name: "Meeting" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await user.click(subject);
  expect(screen.getByRole("option", { name: "Meeting" })).toBeTruthy();
  await user.keyboard("{Escape}mee");
  expect(screen.getByRole("option", { name: "Meeting" })).toBeTruthy();
});

test("the Turkish form shows the requested order and writes the email checkbox", async () => {
  const { service, navigate } = harness(undefined, "tr");
  await screen.findByRole("heading", { name: "Görev Bilgileri" });
  const fieldNames = [
    ...document.querySelectorAll(".record-form-section:first-child [data-form-field]"),
  ].map((field) => field.getAttribute("data-form-field"));
  expect(fieldNames).toEqual(TASKS_FORM_INFORMATION_COLUMNS[0]);
  expect(screen.getByRole("heading", { name: "Açıklama Bilgi" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Adı" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "İlgilisi" })).toBeTruthy();
  const update = vi.spyOn(service, "create");
  const user = userEvent.setup();
  const form = within(screen.getByRole("form"));
  await user.type(form.getByRole("combobox", { name: "Konu" }), "Örnek görev");
  await user.keyboard("{Escape}");
  await user.click(form.getByRole("checkbox", { name: "E-posta ile Hatırlat" }));
  await user.click(screen.getByRole("button", { name: "Kaydet" }));
  await waitFor(() => expect(navigate).toHaveBeenCalled());
  expect(update.mock.calls[0]?.[1]).toMatchObject({ Send_Notification_Email: true });
});
