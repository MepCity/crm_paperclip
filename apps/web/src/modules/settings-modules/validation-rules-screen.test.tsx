// @vitest-environment jsdom
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ValidationRulesScreen } from "./validation-rules-screen";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

const field = (apiName: string, label: string, dataType: FieldDefinition["dataType"] = "text") => ({
  id: `field:${apiName}`,
  apiName,
  label,
  dataType,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: false },
});
const rule = {
  id: "r1",
  field: "Annual_Revenue",
  criteria: { field: "Annual_Revenue", comparator: "less_than" as const, value: 100 },
  message: "At least 100",
  executesOn: "create_edit" as const,
  active: true,
  createdBy: "u",
  createdTime: "2026-05-01T10:00:00.000Z",
  modifiedBy: "u",
  modifiedTime: "2026-05-01T10:00:00.000Z",
};
const data = {
  revision: "v1:3",
  fields: [field("City", "City"), field("Annual_Revenue", "Annual Revenue", "currency")],
  users: [{ id: "u", name: "Example User" }],
  names: { u: "Example User" },
  rules: [rule],
};
const show = (rules = data.rules) =>
  render(<ValidationRulesScreen orgSlug="org-1" module="Leads" data={{ ...data, rules }} />);
function answer(status: number, body: unknown) {
  const fetch = vi.fn(async (_path: string, _init: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetch);
  return () => {
    const [path, init] = fetch.mock.calls[0] ?? [];
    return { path, method: init?.method, ...JSON.parse(String(init?.body)) };
  };
}

describe("ValidationRulesScreen", () => {
  it("lists the rules like the reference and says when there are none", () => {
    show();
    for (const name of ["Field Name", "Validate Using", "Executes On", "Last Modified", "Status"])
      expect(screen.getByRole("columnheader", { name })).toBeDefined();
    const row = screen.getByRole("row", { name: /Annual Revenue/ });
    expect(within(row).getByText("At least 100")).toBeDefined();
    expect(within(row).getByText("Create or Edit")).toBeDefined();
    expect(within(row).getByText("Example User")).toBeDefined();
    expect(
      screen.getByRole("tab", { name: "Validation Rules" }).getAttribute("aria-selected"),
    ).toBe("true");
    cleanup();
    show([]);
    expect(screen.getByText("No Rules Configured.")).toBeDefined();
  });

  it("creates a rule with field ids, starting the condition with the chosen field", async () => {
    const sent = answer(200, { revision: "v1:4" });
    const user = userEvent.setup();
    show([]);
    await user.click(screen.getByRole("button", { name: "Create New Validation Rule" }));
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    await user.selectOptions(screen.getByLabelText("Field to validate"), "City");
    await user.selectOptions(screen.getByLabelText("Operator 1"), "is_empty");
    await user.type(screen.getByLabelText("Message shown under the field"), "Enter a city");
    await user.click(save);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent()).toEqual({
      path: "/crm/v2.2/settings/validation_rules?module=Leads",
      method: "POST",
      expectedRevision: "v1:3",
      command: {
        type: "validationRule.save",
        rule: {
          field: "field:City",
          criteria: { field: "field:City", comparator: "is_empty", value: null },
          message: "Enter a city",
          executesOn: "create_edit",
          active: true,
        },
      },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the window open with the server's reason when a change is refused", async () => {
    const sent = answer(400, { code: "INVALID_DATA", message: "Complete the conditions." });
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Edit the rule of Annual Revenue" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Complete the conditions.");
    expect(sent()).toMatchObject({ method: "PATCH", command: { ruleId: "r1" } });
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("switches a rule off and deletes it after a question", async () => {
    let sent = answer(200, { revision: "v1:4" });
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("switch", { name: "Rule of Annual Revenue is active" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent()).toMatchObject({
      method: "PATCH",
      command: { type: "validationRule.activate", ruleId: "r1", active: false },
    });
    sent = answer(200, { revision: "v1:5" });
    await user.click(screen.getByRole("button", { name: "Delete the rule of Annual Revenue" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() =>
      expect(sent()).toMatchObject({
        method: "DELETE",
        command: { type: "validationRule.delete", ruleId: "r1" },
      }),
    );
  });
});
