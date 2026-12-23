// @vitest-environment jsdom
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapDependencyScreen } from "./map-dependency-screen";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

const field = (
  apiName: string,
  options: readonly string[] = [],
  dataType: FieldDefinition["dataType"] = "picklist",
) => ({
  id: `field:${apiName}`,
  apiName,
  label: apiName,
  dataType,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  custom: true,
  views: { view: true, create: true, edit: true, quickCreate: false },
  ...(options.length
    ? { picklist: options.map((value) => ({ displayValue: value, storedValue: value })) }
    : {}),
});
const data = {
  revision: "v1:3",
  fields: [
    field("Region", ["-None-", "North", "South"]),
    field("Town", ["-None-", "Samsun", "Adana", "Mersin"]),
    field("Services", ["Setup", "Care"], "multiselectpicklist"),
    field("Note", [], "text"),
  ],
  users: [],
  names: { u: "Example User" },
  dependencies: [],
};
const mapping = {
  id: "d1",
  parent: "Region",
  child: "Town",
  values: { North: ["Samsun"] },
  createdBy: "u",
  createdTime: "2026-05-01T10:00:00.000Z",
  modifiedBy: "u",
  modifiedTime: "2026-05-01T10:00:00.000Z",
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
const names = (select: HTMLElement) =>
  within(select)
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("MapDependencyScreen", () => {
  it("creates a mapping: fields, values per parent, preview, save", async () => {
    const sent = answer();
    const user = userEvent.setup();
    render(<MapDependencyScreen orgSlug="org-1" module="Leads" data={data} />);
    expect(screen.getByText("No Mappings Configured.")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Create Map Dependency" }));
    const dialog = screen.getByRole("dialog");
    const parent = within(dialog).getByLabelText(/Parent Field/);
    const child = within(dialog).getByLabelText(/Child Field/) as HTMLSelectElement;
    expect(child.matches(":disabled")).toBe(true);
    // Several values at once can only follow another field.
    expect(names(parent)).not.toContain("Services");
    await user.selectOptions(parent, "Region");
    expect(names(child)).toEqual(expect.arrayContaining(["Town", "Services"]));
    expect(names(child)).not.toContain("Region");
    await user.selectOptions(child, "Town");
    await user.click(within(dialog).getByRole("button", { name: "Next" }));

    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(
      screen.getByRole("button", { name: "Choose the values for South in a window" }),
    );
    const values = screen.getByRole("dialog", { name: 'Choose Values for "South"' });
    await user.type(within(values).getByRole("searchbox"), "a");
    await user.click(within(values).getByLabelText("Adana"));
    await user.click(within(values).getByRole("button", { name: "Done" }));

    await user.click(screen.getByRole("button", { name: "Preview" }));
    const preview = screen.getByRole("dialog", { name: "Preview" });
    expect(within(preview).getByRole("row", { name: "South Adana" })).toBeDefined();
    expect(within(preview).getByRole("row", { name: "North Show All Values" })).toBeDefined();
    await user.click(within(preview).getByRole("button", { name: "Close" }));

    await user.click(save);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent()).toMatchObject({
      method: "POST",
      path: expect.stringContaining("map_dependency"),
    });
    expect(JSON.stringify(sent())).toContain('"South":["Adana"]');
  });

  it("does not offer a child twice or its own ancestor", async () => {
    const user = userEvent.setup();
    render(
      <MapDependencyScreen
        orgSlug="org-1"
        module="Leads"
        data={{ ...data, dependencies: [mapping] }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Create Map Dependency" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Parent Field/), "Town");
    const child = within(dialog).getByLabelText(/Child Field/);
    expect(names(child)).toContain("Services");
    expect(names(child)).not.toContain("Town");
    expect(names(child)).not.toContain("Region");
  });

  it("asks before it drops changes, and before it deletes", async () => {
    const sent = answer();
    const user = userEvent.setup();
    render(
      <MapDependencyScreen
        orgSlug="org-1"
        module="Leads"
        data={{ ...data, dependencies: [mapping] }}
      />,
    );
    expect(screen.getByRole("row", { name: /Region Town Example User/ })).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Edit the mapping Region → Town" }));
    await user.click(
      screen.getByRole("button", { name: "Choose the values for North in a window" }),
    );
    await user.click(screen.getByLabelText("Select All"));
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Leave" }));
    await user.click(screen.getByRole("button", { name: "Delete the mapping Region → Town" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent().method).toBe("DELETE");
  });
});
