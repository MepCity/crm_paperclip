// @vitest-environment jsdom
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
} from "@crm/core/customization/test-fields";
import type { FieldDefinition, RecordInput, SubformFormat, SubformRow } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { RecordFormScreen } from "@/components/records/form/record-form-screen";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { accountsScreenDefinition } from "@/modules/accounts/definition";
import { render } from "@/test/render";
import { DetailsCard } from "../detail/details-card";
import { historyEventToTimeline } from "../detail/timeline/record-timeline-history";

afterEach(cleanup);

const standard: SubformFormat = {
  ...{ type: "standard", maxRows: 3, reorder: true, title: "Task", bulkAdd: "Customer" },
  columns: [
    { apiName: "Task", label: "Task", dataType: "text", required: true, maxLength: 20 },
    { apiName: "Hours", label: "Hours", dataType: "integer" },
    {
      ...{ apiName: "Twice", label: "Twice", dataType: "double" },
      formula: { expression: `\${Hours} * 2`, blank: "empty" },
    },
    { apiName: "Customer", label: "Customer", dataType: "lookup", lookup: { module: "Accounts" } },
  ],
};
const fixed: SubformFormat = {
  ...{ type: "fixed", maxRows: 2, reorder: false },
  columns: [
    {
      ...{ apiName: "Quarter", label: "Quarter", dataType: "picklist", given: true },
      picklist: fieldOptions("Q1", "Q2"),
    },
    { apiName: "Target", label: "Target", dataType: "integer" },
  ],
  rows: [
    { id: "r1", values: { Quarter: "Q1" } },
    { id: "r2", values: { Quarter: "Q2" } },
  ],
};
let organization = 0;
async function setup(subform: SubformFormat, required = false) {
  const orgId = `subform-form-${++organization}`;
  const ctx = {
    ...{ orgId, orgSlug: "subforms", orgName: "Subforms", userId: "user" },
    role: "admin" as const,
  };
  await addTestFields(ctx, "Accounts", [
    {
      ...{ ...fieldBase, required, massUpdate: false, acceptsJsonArray: true, subform },
      ...{ apiName: "Work", label: "Work", dataType: "subform" },
    } as NewField,
  ]);
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
  });
  const visited: string[] = [];
  const show = (more: { recordId?: string; cloneSourceId?: string } = {}) =>
    render(
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <RecordFormScreen
          currentUserId={ctx.userId}
          {...more}
          config={{
            module: "Accounts",
            rules: accountsScreenDefinition.form.rules,
            paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "list" },
            navigate: (path) => visited.push(path),
          }}
        />
      </ApiProvider>,
    );
  const add = (name: string, more: RecordInput = {}) =>
    fixture.create("Accounts", { Account_Name: name, ...more });
  const saved = async () => {
    await waitFor(() => expect(visited).toHaveLength(1));
    return fixture.get("Accounts", visited[0]?.replace("detail:", "") ?? "");
  };
  return { fixture, show, add, saved, visited };
}
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const name = async (value: string) => {
  await screen.findByRole("group", { name: "Work" });
  const input = document.querySelector('[data-form-field="Account_Name"] input') as Element;
  fireEvent.change(input, { target: { value } });
};

test("rows are written, copied, moved and taken out, and saved with the record", async () => {
  const { show, saved } = await setup(standard);
  show();
  await name("One");
  type("Task, row 1", "Build");
  type("Hours, row 1", "3");
  expect(screen.getByRole("cell", { name: "6" })).toBeDefined();
  press("Clone row 1");
  type("Task, row 2", "Test");
  press("Add row");
  expect(screen.getByText("This list holds at most 3 rows.")).toBeDefined();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add row" }).disabled).toBe(true);
  press("Move row 2 up");
  type("Task, row 3", "Gone");
  press("Delete row 3");
  press("Save");
  expect(((await saved()).fields.Work as SubformRow[]).map((row) => [row.Task, row.Twice])).toEqual(
    [
      ["Test", 6],
      ["Build", 6],
    ],
  );
});

test("a cell that is missing or refused says so in its row, and blank rows do not count", async () => {
  const { show, saved, visited } = await setup(standard, true);
  show();
  await name("One");
  press("Save");
  expect(await screen.findByText("Work cannot be empty.")).toBeDefined();
  press("Add row");
  type("Hours, row 2", "4");
  press("Save");
  const message = await screen.findByText("Task cannot be empty.");
  expect(message.closest("tr")).toBe(screen.getByLabelText("Task, row 2").closest("tr"));
  expect(visited).toEqual([]);
  type("Task, row 2", "Build");
  expect(screen.queryByText("Task cannot be empty.")).toBeNull();
  press("Save");
  expect((await saved()).fields.Work).toMatchObject([{ Task: "Build", Hours: 4 }]);
});

test("many records are added as rows at once, as far as there is room", async () => {
  const user = userEvent.setup();
  const { show, add, saved } = await setup(standard);
  for (const other of ["Alpha", "Beta", "Gamma", "Delta"]) await add(other);
  show();
  await name("One");
  await user.click(screen.getByRole("button", { name: "Add Customer" }));
  const dialog = await screen.findByRole("dialog");
  for (const other of ["Alpha", "Beta", "Gamma", "Delta"])
    await user.click(await within(dialog).findByRole("checkbox", { name: other }));
  await user.click(within(dialog).getByRole("button", { name: "Add" }));
  await screen.findByText("This list holds at most 3 rows.");
  for (const n of [1, 2, 3]) type(`Task, row ${n}`, `Visit ${n}`);
  press("Save");
  expect((await saved()).fields.Work).toMatchObject([
    { Task: "Visit 1", Customer: { name: "Alpha" } },
    { Task: "Visit 2", Customer: { name: "Beta" } },
    { Task: "Visit 3", Customer: { name: "Gamma" } },
  ]);
}, 20_000);

test("a fixed subform asks only for what its rows leave open", async () => {
  const { show, saved } = await setup(fixed);
  show();
  await name("One");
  expect(screen.getByText("Q1 label")).toBeDefined();
  expect(screen.queryByLabelText("Quarter, row 1")).toBeNull();
  expect(screen.queryByRole("button", { name: "Add row" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete row 1" })).toBeNull();
  type("Target, row 2", "50");
  press("Save");
  expect((await saved()).fields.Work).toMatchObject([
    { Quarter: "Q1", Target: null },
    { Quarter: "Q2", Target: 50 },
  ]);
});

test("stored rows open in the form and a copy gets rows of its own", async () => {
  const { show, add, saved } = await setup(standard);
  const source = await add("One", { Work: [{ Task: "Build", Hours: 2 }] });
  show({ cloneSourceId: source.id });
  await name("Two");
  expect(screen.getByLabelText<HTMLInputElement>("Task, row 1").value).toBe("Build");
  type("Hours, row 1", "5");
  press("Save");
  const copy = await saved();
  expect(copy.id).not.toBe(source.id);
  expect(copy.fields.Work).toMatchObject([{ Task: "Build", Hours: 5, Twice: 10 }]);
});

test("the record page lists the rows and the timeline tells what happened to them", () => {
  const field = {
    ...{ apiName: "Work", label: "Work", dataType: "subform", custom: true, subform: standard },
    views: { view: true, create: true, edit: true, quickCreate: false },
  } as unknown as FieldDefinition;
  const value = [
    {
      ...{ id: "a", Task: "Build", Hours: 2, Twice: 4 },
      Customer: { module: "Accounts", id: "7", name: "Alpha" },
    },
  ];
  render(
    <DetailsCard
      sections={[{ title: "Info", fields: [{ field, value, column: "left" }] }]}
      format={{} as never}
    />,
  );
  const table = screen.getByRole("table", { name: "Work" });
  expect(within(table).getAllByRole("columnheader")).toHaveLength(5);
  for (const text of ["Build", "Alpha", "4"]) expect(within(table).getByText(text)).toBeDefined();
  const event = {
    ...{ id: "e", occurredAt: "2026-01-01T00:00:00Z", kind: "fields_updated" },
    ...{ actor: { id: "u", name: "User" }, subject: { module: "Accounts", recordId: "1" } },
    changes: [
      {
        ...{ apiName: "Work", label: "Work", dataType: "subform", old: null, new: null },
        rows: [
          { kind: "added", number: 2, title: "Test" },
          { kind: "removed", number: 1, title: null },
        ],
      },
    ],
  };
  expect(historyEventToTimeline(event as never, {} as never).title).toBe(
    "Work: row 2 (Test) added, row 1 deleted",
  );
});
