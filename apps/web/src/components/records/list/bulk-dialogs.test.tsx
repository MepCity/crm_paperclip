import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { CreateTasksDialog } from "./create-tasks-dialog";
import { MassConvertDialog } from "./mass-convert-dialog";

afterEach(cleanup);

function setup() {
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "org-1",
    orgName: "Org",
    userId: "user-1",
    role: "admin" as const,
  };
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      {children}
    </ApiProvider>
  );
  return { records, wrapper };
}

test("Mass Convert puts leads of one company under one account", async () => {
  const { records, wrapper } = setup();
  const known = await records.create("Accounts", { Account_Name: "IŞIK Yapı" });
  const leads = [];
  for (const [Last_Name, Company] of [
    ["Bir", "ışık yapı"],
    ["İki", "Synthetic New Company"],
    ["Üç", "Synthetic New Company"],
  ] as const)
    leads.push(await records.create("Leads", { Last_Name, Company }));
  const onDone = vi.fn();
  render(
    <MassConvertDialog leadIds={leads.map((lead) => lead.id)} onClose={vi.fn()} onDone={onDone} />,
    { wrapper },
  );
  await userEvent.click(screen.getByRole("button", { name: "Convert" }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  const accounts = [];
  for (const lead of leads) {
    const { fields } = await records.get("Leads", lead.id);
    expect(fields.Converted__s).toBe(true);
    accounts.push((fields.Converted_Account as { id: string }).id);
  }
  expect(accounts[0]).toBe(known.id);
  expect(accounts[1]).toBe(accounts[2]);
  expect(accounts[1]).not.toBe(known.id);
});

test("Mass Convert follows the single conversion: known contact, notes, tasks and tags", async () => {
  const { records, wrapper } = setup();
  const account = await records.create("Accounts", { Account_Name: "Synthetic Known" });
  const contact = await records.create("Contacts", {
    Last_Name: "Known",
    Email: "info@synthetic.test",
    Account_Name: { module: "Accounts", id: account.id },
  });
  const lead = await records.create("Leads", {
    Last_Name: "Known",
    Company: "Synthetic Other Spelling",
    Email: "INFO@synthetic.test",
  });
  const fresh = await records.create("Leads", {
    Last_Name: "Fresh",
    Company: "Synthetic Fresh",
  });
  const tag = await records.tags.createTag("Leads", { name: "Synthetic tag", color: null });
  await records.tags.addTags("Leads", fresh.id, [tag.id]);
  const note = await records.create("Notes", {
    Note_Content: "Synthetic note",
    Parent_Id: { module: "Leads", id: lead.id },
  });
  const task = await records.create("Tasks", {
    Subject: "Synthetic task",
    Who_Id: { module: "Leads", id: lead.id },
  });
  const onDone = vi.fn();
  render(<MassConvertDialog leadIds={[lead.id, fresh.id]} onClose={vi.fn()} onDone={onDone} />, {
    wrapper,
  });
  await userEvent.click(screen.getByRole("button", { name: "Convert" }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  const { fields } = await records.get("Leads", lead.id);
  expect(fields.Converted_Contact).toMatchObject({ id: contact.id });
  expect(fields.Converted_Account).toMatchObject({ id: account.id });
  const moved = { module: "Contacts", id: contact.id };
  expect((await records.get("Notes", note.id)).fields.Parent_Id).toMatchObject(moved);
  expect((await records.get("Tasks", task.id)).fields.Who_Id).toMatchObject(moved);
  const created = (await records.get("Leads", fresh.id)).fields.Converted_Contact as { id: string };
  expect((await records.get("Contacts", created.id)).fields.Tag).toMatchObject([
    { name: "Synthetic tag" },
  ]);
});

test("Mass Convert reports a failed lead, keeps the others and does not repeat them", async () => {
  const { records, wrapper } = setup();
  const good = await records.create("Leads", { Last_Name: "Good", Company: "Synthetic A" });
  const converted = await records.create("Leads", { Last_Name: "Old", Company: "Synthetic B" });
  await records.convertLead(converted.id, { contact: { create: {} } });
  const onDone = vi.fn();
  render(
    <MassConvertDialog leadIds={[converted.id, good.id]} onClose={vi.fn()} onDone={onDone} />,
    { wrapper },
  );
  await userEvent.click(screen.getByRole("button", { name: "Convert" }));
  expect((await screen.findByRole("alert")).textContent).toContain("1 of 2 records failed");
  expect((await records.get("Leads", good.id)).fields.Converted__s).toBe(true);
  expect(onDone).not.toHaveBeenCalled();
  // A second run would fail for both leads if it repeated the converted one.
  await userEvent.click(screen.getByRole("button", { name: "Convert" }));
  expect((await screen.findByRole("alert")).textContent).toContain("1 of 2 records failed");
});

test.each([
  ["Leads", "Who_Id", { Last_Name: "Task Lead", Company: "Synthetic" }],
  ["Accounts", "What_Id", { Account_Name: "Task Account" }],
] as const)("Create Task links one task to each %s record", async (module, link, input) => {
  const { records, wrapper } = setup();
  const targets = [await records.create(module, input), await records.create(module, input)];
  const onDone = vi.fn();
  render(
    <CreateTasksDialog
      module={module}
      recordIds={targets.map((target) => target.id)}
      onClose={vi.fn()}
      onDone={onDone}
    />,
    { wrapper },
  );
  await screen.findByRole("textbox", { name: /Subject/ });
  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  const subject = `Synthetic follow-up ${module}`;
  await userEvent.type(screen.getByRole("textbox", { name: /Subject/ }), subject);
  await userEvent.click(save);
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  const view = (await records.listViews("Tasks")).find((item) => item.isDefault);
  const tasks = await records.list("Tasks", {
    viewId: view?.id ?? "",
    page: 1,
    perPage: 10,
    filters: { field: "Subject", comparator: "equal", value: subject },
  });
  expect(tasks.records.map((task) => (task.fields[link] as { id: string }).id).sort()).toEqual(
    targets.map((target) => target.id).sort(),
  );
});

test("Create Task takes the due date as DD.MM.YYYY like the record forms", async () => {
  const { records, wrapper } = setup();
  const lead = await records.create("Leads", { Last_Name: "Dated Lead", Company: "Synthetic" });
  const onDone = vi.fn();
  render(
    <CreateTasksDialog module="Leads" recordIds={[lead.id]} onClose={vi.fn()} onDone={onDone} />,
    { wrapper },
  );
  const subject = "Synthetic dated follow-up";
  const subjectField = await screen.findByRole("textbox", { name: /Subject/ });
  const more = screen.getByRole("button", { name: "Add more details" });
  expect(more.closest("footer")).toContain(screen.getByRole("button", { name: "Save" }));
  await userEvent.click(more);
  await userEvent.type(subjectField, subject);
  expect(screen.queryByRole("button", { name: "Add more details" })).toBeNull();
  await userEvent.type(screen.getByRole("textbox", { name: /Description/ }), "Synthetic words");
  const due = screen.getByRole("textbox", { name: /Due Date/ }) as HTMLInputElement;
  expect(due.placeholder).toBe("DD.MM.YYYY");
  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  await userEvent.type(due, "15.02.20");
  expect(save.disabled).toBe(true);
  await userEvent.type(due, "27");
  expect(save.disabled).toBe(false);
  await userEvent.click(screen.getByRole("switch", { name: "Reminder" }));
  const email = screen.getByRole<HTMLInputElement>("checkbox", { name: "Remind by email" });
  expect(email.checked).toBe(true);
  await userEvent.click(email);
  await userEvent.click(email);
  await userEvent.click(save);
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  const view = (await records.listViews("Tasks")).find((item) => item.isDefault);
  const tasks = await records.list("Tasks", {
    viewId: view?.id ?? "",
    page: 1,
    perPage: 10,
    filters: { field: "Subject", comparator: "equal", value: subject },
  });
  expect(tasks.records.map(({ fields }) => fields)).toMatchObject([
    {
      Due_Date: "2027-02-15",
      Remind_At: { ALARM: expect.stringContaining("ACTION=EMAILANDPOPUP;") },
      Description: "Synthetic words",
      Status: "Not Started",
      Priority: "High",
    },
  ]);
});
