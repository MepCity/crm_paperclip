import type { FieldDefinition } from "@crm/core/records";
import type { Territory, TerritorySettings } from "@crm/core/records/territories";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { deleteTerritory, saveTerritory, startTerritories, switchTerritoryRules } from "./actions";
import { TerritoryEditor } from "./territory-editor";
import { TerritoryList } from "./territory-list";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => "/crm/acme",
  useRouter: () => router,
}));
vi.mock("./actions", () => {
  const done = () => vi.fn(async () => ({ status: "success" }));
  return {
    startTerritories: done(),
    switchTerritories: done(),
    switchTerritoryRules: done(),
    saveTerritory: done(),
    deleteTerritory: done(),
    runTerritoryRules: done(),
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const settings: TerritorySettings = {
  active: true,
  basis: "scratch",
  leadRules: false,
  dealRules: false,
  rulesRevision: 1,
  leadsChangedAt: 1,
  dealsChangedAt: 1,
  former: {},
};
const territory = (id: string, name: string, parentId: string | null): Territory => ({
  id,
  name,
  description: "",
  parentId,
  managerId: null,
  memberIds: ["ada"],
  permission: "read",
  rules: { Accounts: null, Leads: null, Deals: null },
  changedAt: 1,
  revision: 3,
  createdBy: "ada",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T00:00:00.000Z",
});
const all = [
  territory("world", "World", null),
  territory("north", "North", "world"),
  territory("city", "City", "north"),
];
const users = [{ id: "ada", name: "Ada" }];
const fields = {
  Accounts: [
    { apiName: "Phone", label: "Phone", dataType: "text", views: {} } as unknown as FieldDefinition,
  ],
  Leads: [],
  Deals: [],
};
const list = (over = {}) => (
  <TerritoryList
    orgSlug="acme"
    settings={settings}
    territories={all}
    run={null}
    users={users}
    {...over}
  />
);

describe("territory settings", () => {
  it("asks once how to begin", async () => {
    render(list({ settings: null, territories: [] }));
    await userEvent.click(screen.getByRole("button", { name: "Get Started" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: /Follow the role hierarchy/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Get Started" }));
    expect(startTerritories).toHaveBeenCalledWith("acme", "roles");
  });

  it("moves the territories below a deleted one, never into its own branch", async () => {
    render(list());
    await userEvent.click(screen.getByRole("button", { name: "Delete North" }));
    const target = screen.getByRole("combobox", { name: "Move the territories below it to" });
    expect(
      within(target)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["None (top level)", "World"]);
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }),
    );
    expect(deleteTerritory).toHaveBeenCalledWith("acme", "north", "world");
  });

  it("switches the rules of leads and shows the progress of a run", async () => {
    const run = {
      ...{ id: "r", rulesRevision: 1, startedBy: "ada", startedAt: "2026-12-01T00:00:00.000Z" },
      ...{ done: 500, total: 2000, finishedAt: null, settled: 0 },
    };
    render(list({ run }));
    expect(screen.getByRole("status").textContent).toContain("500 of 2000");
    expect(screen.getByRole("button", { name: "Run the Rules" })).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByRole("switch", { name: "Lead rules" }));
    expect(switchTerritoryRules).toHaveBeenCalledWith("acme", {
      leadRules: true,
      dealRules: false,
    });
  });

  it("offers only to switch on while it is off", () => {
    render(list({ settings: { ...settings, active: false } }));
    expect(screen.getByRole("button", { name: "Switch On" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "North" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
  });

  it("saves a new child territory", async () => {
    render(
      <TerritoryEditor
        orgSlug="acme"
        parentId="north"
        territories={all}
        settings={settings}
        fields={fields}
        users={users}
      />,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Territory Name" }), "Harbour");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(vi.mocked(saveTerritory).mock.calls[0]?.slice(0, 2)).toEqual([
      "acme",
      {
        name: "Harbour",
        description: "",
        parentId: "north",
        managerId: null,
        memberIds: [],
        permission: "read",
        rules: { Accounts: null, Leads: null, Deals: null },
      },
    ]);
  });

  it("tells which rule was refused", async () => {
    vi.mocked(saveTerritory).mockResolvedValueOnce({
      status: "error",
      message: "Check the highlighted fields.",
      fieldErrors: { "rules.Accounts": ["Complete the conditions."] },
    });
    render(
      <TerritoryEditor
        orgSlug="acme"
        territory={all[1]}
        parentId={null}
        territories={all}
        settings={settings}
        fields={fields}
        users={users}
      />,
    );
    await userEvent.click(screen.getAllByRole("checkbox")[0] as HTMLElement);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Account rule: Complete the conditions.",
    );
    expect(vi.mocked(saveTerritory).mock.calls[0]?.[2]).toEqual({ id: "north", revision: 3 });
  });
});
