// @vitest-environment jsdom
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LayoutRulesScreen } from "./layout-rules-screen";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

const field = (
  apiName: string,
  dataType: FieldDefinition["dataType"] = "text",
  required = false,
) => ({
  id: `field:${apiName}`,
  apiName,
  label: apiName,
  dataType,
  required,
  readOnly: false,
  unique: false,
  massUpdate: true,
  custom: true,
  views: { view: true, create: true, edit: true, quickCreate: false },
});
const data = {
  revision: "v1:3",
  fields: [field("City"), field("Company", "text", true), field("Fax"), field("Note", "textarea")],
  users: [],
  names: { u: "Example User" },
  sections: [
    { id: "s1", label: "Main part", fields: ["Company", "City"] },
    { id: "s2", label: "Extra part", fields: ["Fax"] },
  ],
  rules: [
    {
      id: "r1",
      name: "Cities",
      description: "By place",
      primaryField: "City",
      active: true,
      conditions: [
        {
          criteria: { field: "City", comparator: "equal" as const, value: "Izmir" },
          showFields: [],
          showSections: ["s2"],
          requireFields: ["Note"],
        },
      ],
      createdBy: "u",
      createdTime: "2026-05-01T10:00:00.000Z",
      modifiedBy: "u",
      modifiedTime: "2026-05-01T10:00:00.000Z",
    },
  ],
};
function answer() {
  const fetch = vi.fn(async (_path: string, _init: RequestInit) =>
    Response.json({ revision: "v1:4" }),
  );
  vi.stubGlobal("fetch", fetch);
  return () => {
    const [path, init] = fetch.mock.calls[0] ?? [];
    return { path, method: init?.method, ...JSON.parse(String(init?.body)) };
  };
}

describe("LayoutRulesScreen", () => {
  it("lists rules with the reference's columns", () => {
    render(<LayoutRulesScreen orgSlug="org-1" module="Leads" data={data} />);
    for (const name of ["Name", "Primary Field", "Last Modified", "Status"])
      expect(screen.getByRole("columnheader", { name })).toBeDefined();
    const row = screen.getByRole("row", { name: /Cities/ });
    expect(within(row).getByText("City")).toBeDefined();
    expect(within(row).getByText("Example User")).toBeDefined();
  });

  it("writes a rule with what it shows and requires, and offers only what can be hidden", async () => {
    const sent = answer();
    const user = userEvent.setup();
    render(<LayoutRulesScreen orgSlug="org-1" module="Leads" data={{ ...data, rules: [] }} />);
    await user.click(screen.getByRole("button", { name: "New Layout Rule" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Cities");
    const primary = within(dialog).getByLabelText("Primary Field");
    expect(within(primary).queryByRole("option", { name: "Note" })).toBeNull();
    await user.selectOptions(primary, "City");
    await user.selectOptions(within(dialog).getByLabelText("Operator 1"), "is_not_empty");
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    const part = (title: string) =>
      within(within(dialog).getByText(title).closest("details") as HTMLElement);
    await user.click(within(dialog).getByText("Show Fields"));
    // A required field and the deciding field cannot be hidden, nor a section that holds one.
    expect(part("Show Fields").queryByLabelText("Company")).toBeNull();
    expect(part("Show Fields").queryByLabelText("City")).toBeNull();
    expect(part("Show Sections").queryByLabelText("Main part")).toBeNull();
    await user.click(part("Show Sections").getByLabelText("Extra part"));
    await user.click(part("Set Mandatory Fields").getByLabelText("Note"));
    await user.click(save);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent()).toMatchObject({
      path: "/crm/v2.2/settings/layout_rules?module=Leads",
      method: "POST",
      command: {
        type: "layoutRule.save",
        rule: {
          name: "Cities",
          primaryField: "field:City",
          active: true,
          conditions: [
            {
              criteria: { field: "field:City", comparator: "is_not_empty" },
              showFields: [],
              showSections: ["s2"],
              requireFields: ["field:Note"],
            },
          ],
        },
      },
    });
  });

  it("keeps everything of a rule that is edited", async () => {
    const sent = answer();
    const user = userEvent.setup();
    render(<LayoutRulesScreen orgSlug="org-1" module="Leads" data={data} />);
    await user.click(screen.getByRole("button", { name: "Edit the rule of Cities" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent()).toMatchObject({
      method: "PATCH",
      command: {
        ruleId: "r1",
        rule: {
          description: "By place",
          conditions: [
            {
              criteria: { field: "field:City", comparator: "equal", value: "Izmir" },
              showSections: ["s2"],
              requireFields: ["field:Note"],
            },
          ],
        },
      },
    });
  });
});
