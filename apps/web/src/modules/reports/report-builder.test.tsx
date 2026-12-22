import type { ReportDefinition } from "@crm/core/definitions";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { FormatProvider } from "@/lib/format-context";
import { ReportBuilder, type ReportBuilderActions } from "./report-builder";

const field = (apiName: string, label: string, dataType = "text"): FieldDefinition => ({
  apiName,
  label,
  dataType: dataType as FieldDefinition["dataType"],
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: {} as FieldDefinition["views"],
});
const saved: ReportDefinition = {
  id: "report",
  revision: 2,
  module: "Leads",
  name: "Saved",
  description: "",
  columns: ["Last_Name"],
  criteria: null,
  grouping: null,
  createdAt: "2026-10-27",
  updatedAt: "2026-10-27",
  createdBy: "admin",
  updatedBy: "admin",
};
function setup(initial?: ReportDefinition, organizationFormat = false) {
  const actions: ReportBuilderActions = {
    fields: vi.fn(async () => ({
      ok: true as const,
      value: [
        field("Last_Name", "Last Name"),
        field("Company", "Company"),
        field("Score", "Score", "integer"),
        field("Amount", "Amount", "currency"),
        field("Closing", "Closing", "date"),
      ],
    })),
    save: vi.fn(async () => ({ ok: true as const, value: saved })),
    run: vi.fn(async () => ({
      ok: true as const,
      value: {
        ...saved,
        folder: null,
        lastAccessedDate: null,
        headings: ["Last Name"],
        rows: [["Visible"]],
      },
    })),
  };
  const onSaved = vi.fn();
  const builder = (
    <ReportBuilder
      module="Leads"
      actions={actions}
      onCancel={vi.fn()}
      onSaved={onSaved}
      initial={initial}
    />
  );
  render(
    organizationFormat ? (
      <FormatProvider format={formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT)}>
        {builder}
      </FormatProvider>
    ) : (
      builder
    ),
  );
  return { actions, onSaved, user: userEvent.setup() };
}
afterEach(cleanup);
it("selects ordered columns, builds typed criteria, previews without saving and then creates", async () => {
  const { user, actions, onSaved } = setup();
  await user.type(await screen.findByRole("textbox", { name: "Report Name" }), "My report");
  await user.click(await screen.findByRole("checkbox", { name: "Last Name" }));
  await user.click(screen.getByRole("checkbox", { name: "Company" }));
  await user.click(screen.getByRole("button", { name: "Move Company up" }));
  await user.click(screen.getByRole("button", { name: "Add filter" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter 1 field" }), "Score");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Filter 1 operator" }),
    "greater_than",
  );
  await user.type(screen.getByRole("textbox", { name: "Filter 1 value" }), "10");
  await user.click(screen.getByRole("button", { name: "Run" }));
  await screen.findByText("Visible");
  expect(actions.save).not.toHaveBeenCalled();
  expect(actions.run).toHaveBeenCalledWith(
    expect.objectContaining({
      columns: ["Company", "Last_Name"],
      criteria: {
        groupOperator: "and",
        group: [{ field: "Score", comparator: "greater_than", value: 10 }],
      },
      grouping: null,
    }),
  );
  expect(screen.getByRole("combobox", { name: "Grouping" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({ name: "My report" }), {
    idempotencyKey: expect.any(String),
  });
  expect(onSaved).toHaveBeenCalledWith(saved);
});
it("preserves a failed draft and idempotency key on retry; editing sends the loaded revision", async () => {
  const { user, actions } = setup();
  const save = vi.mocked(actions.save);
  save.mockResolvedValue({ ok: false as const, error: { code: "unavailable" as const } });
  await user.type(await screen.findByRole("textbox", { name: "Report Name" }), "Retry report");
  await user.click(await screen.findByRole("checkbox", { name: "Last Name" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect(screen.getByRole("textbox", { name: "Report Name" })).toHaveProperty(
    "value",
    "Retry report",
  );
  cleanup();
  const editing = setup(saved);
  await screen.findByRole("checkbox", { name: "Last Name" });
  vi.mocked(editing.actions.save).mockResolvedValue({
    ok: false as const,
    error: { code: "conflict" },
  });
  await editing.user.click(screen.getByRole("button", { name: "Save" }));
  expect(editing.actions.save).toHaveBeenCalledWith(expect.objectContaining({ name: "Saved" }), {
    id: "report",
    expectedRevision: 2,
  });
  expect((await screen.findByRole("alert")).textContent).toContain("Reload");
  expect(editing.onSaved).not.toHaveBeenCalled();
});

it("does not silently flatten nested saved criteria", async () => {
  const nested = {
    ...saved,
    criteria: {
      groupOperator: "and" as const,
      group: [
        {
          groupOperator: "or" as const,
          group: [{ field: "Last_Name", comparator: "equal" as const, value: "A" }],
        },
      ],
    },
  };
  setup(nested);
  await screen.findByRole("checkbox", { name: "Last Name" });
  expect(screen.getByRole("alert").textContent).toContain("nested conditions");
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
});

it("reads filter numbers and dates in the organization format", async () => {
  const { user, actions } = setup(undefined, true);
  await user.click(await screen.findByRole("checkbox", { name: "Last Name" }));
  await user.click(screen.getByRole("button", { name: "Add filter" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter 1 field" }), "Amount");
  const amount = screen.getByRole("textbox", { name: "Filter 1 value" });
  const run = screen.getByRole("button", { name: "Run" });
  await user.type(amount, "1.23.4");
  expect(run).toHaveProperty("disabled", true);
  await user.clear(amount);
  await user.type(amount, "2.500,50");
  await user.click(screen.getByRole("button", { name: "Add filter" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter 2 field" }), "Closing");
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter 2 operator" }), "before");
  expect(run).toHaveProperty("disabled", true);
  const day = screen.getByRole("textbox", { name: "Filter 2 value" });
  await user.type(day, "31.02.2026");
  expect(run).toHaveProperty("disabled", true);
  await user.clear(day);
  await user.type(day, "15.09.2026");
  await user.click(run);
  await screen.findByText("Visible");
  expect(actions.run).toHaveBeenCalledWith(
    expect.objectContaining({
      criteria: {
        groupOperator: "and",
        group: [
          { field: "Amount", comparator: "equal", value: 2500.5 },
          { field: "Closing", comparator: "less_than", value: "2026-09-15" },
        ],
      },
    }),
  );
});
