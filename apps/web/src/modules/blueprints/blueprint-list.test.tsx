import type { BlueprintRow, BlueprintUsage } from "@crm/core/blueprints";
import { emptyDefinition } from "@crm/core/blueprints/model";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { render } from "@/test/render";
import { BlueprintList } from "./blueprint-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    loadModuleChoices: vi.fn(),
    createBlueprint: vi.fn(),
    setBlueprintEnabled: vi.fn(),
    deleteBlueprint: vi.fn(),
    copyBlueprint: vi.fn(),
    reorderBlueprints: vi.fn(),
    findBlueprintRecords: vi.fn(),
    moveBlueprintRecords: vi.fn(),
    loadBlueprintUsage: vi.fn(),
    loadBlueprintModules: vi.fn(),
    loadBlueprintRecordUsage: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./actions", () => actions);

const field = (apiName: string, dataType: string, more: Partial<FieldDefinition> = {}) =>
  ({
    apiName,
    label: apiName.replaceAll("_", " "),
    dataType,
    required: false,
    readOnly: false,
    views: { create: true, edit: true, quickCreate: true, detail: true },
    ...more,
  }) as unknown as FieldDefinition;
const choices: EditorChoices = {
  module: "Leads",
  fields: [
    field("City", "text"),
    field("Lead_Status", "picklist", {
      picklist: [{ storedValue: "New", displayValue: "New" }] as never,
    }),
  ],
  users: [{ id: "ada", name: "Ada" }],
  roles: [],
  groups: [],
  assignmentRules: [],
  emailTemplates: [],
  taskFields: [],
};
const blueprint = (id: string, values: Partial<BlueprintRow> = {}): BlueprintRow => ({
  id,
  name: `Flow ${id}`,
  description: "",
  module: "Leads",
  layoutId: "standard",
  field: "Lead_Status",
  enabled: true,
  position: 1,
  draft: null,
  published: { ...emptyDefinition(), version: 1, publishedAt: "2026-12-01T09:00:00.000Z" },
  revision: 1,
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T09:00:00.000Z",
  records: 0,
  ...values,
});
const show = (blueprints: BlueprintRow[], usage: BlueprintUsage[] = []) =>
  render(
    <BlueprintList
      orgSlug="acme"
      blueprints={blueprints}
      usage={usage}
      runs={[]}
      users={choices.users}
      fieldLabels={{}}
      choices={choices}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true, value: "id" });
});
afterEach(cleanup);

it("creates a blueprint from a pick list and opens its editor", async () => {
  const user = userEvent.setup();
  show([]);
  await user.click(screen.getByRole("button", { name: "+ Create Blueprint" }));
  const dialog = within(await screen.findByRole("dialog"));
  const next = dialog.getByRole("button", { name: "Next" });
  await user.type(dialog.getByLabelText("Blueprint Name"), "Follow up");
  expect(next.hasAttribute("disabled")).toBe(true);
  const offered = within(dialog.getByLabelText("Choose field")).getAllByRole("option");
  expect(offered.map((option) => option.textContent)).toEqual(["-None-", "Lead Status"]);
  await user.selectOptions(dialog.getByLabelText("Choose field"), "Lead_Status");
  await user.click(dialog.getByText("Advanced configuration"));
  await user.click(dialog.getByRole("checkbox", { name: /continuous/ }));
  await user.click(next);
  expect(actions.createBlueprint).toHaveBeenCalledWith("acme", {
    name: "Follow up",
    description: "",
    module: "Leads",
    field: "Lead_Status",
    criteria: null,
    continuous: true,
  });
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/blueprint/id"));
});

it("asks what happens to the records inside before it switches off", async () => {
  const user = userEvent.setup();
  show([blueprint("a", { records: 2 }), blueprint("b"), blueprint("c", { published: null })]);
  await user.click(screen.getByRole("switch", { name: "Flow b switched on" }));
  expect(actions.setBlueprintEnabled).toHaveBeenLastCalledWith("acme", "b", false);
  await waitFor(() => expect(router.refresh).toHaveBeenCalled());

  await user.click(screen.getByRole("switch", { name: "Flow a switched on" }));
  expect(actions.setBlueprintEnabled).toHaveBeenCalledTimes(1);
  const dialog = within(await screen.findByRole("alertdialog"));
  await user.click(dialog.getByLabelText(/They leave the process now/));
  await user.click(dialog.getByRole("button", { name: "Switch off" }));
  expect(actions.setBlueprintEnabled).toHaveBeenLastCalledWith("acme", "a", false, "release");
  // Nothing to switch on yet.
  expect(
    screen.getByRole<HTMLInputElement>("switch", { name: "Flow c switched on" }).disabled,
  ).toBe(true);
});

it("copies, reorders and deletes, and marks a draft beside a published version", async () => {
  const user = userEvent.setup();
  show([blueprint("a", { draft: emptyDefinition() }), blueprint("b", { records: 1 })]);
  expect(screen.getByText(/^Note: \* Shows the draft copy/)).toBeTruthy();
  expect(screen.getByRole("row", { name: /^Flow a \*/ })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "More actions for Flow a" }));
  await user.click(screen.getByRole("menuitem", { name: "Copy" }));
  expect(actions.copyBlueprint).toHaveBeenCalledWith("acme", "a", "Copy of Flow a");

  expect(
    screen.getByRole("button", { name: "Reorder Blueprints" }).getAttribute("aria-disabled"),
  ).toBe("true");
  await user.click(screen.getByRole("button", { name: "Filter by module All Modules" }));
  await user.click(screen.getByRole("option", { name: "Leads" }));
  await user.click(screen.getByRole("button", { name: "Reorder Blueprints" }));
  await user.click(screen.getByRole("button", { name: "Move Flow b up" }));
  await user.click(screen.getByRole("button", { name: "Save order" }));
  expect(actions.reorderBlueprints).toHaveBeenCalledWith("acme", "Leads", ["b", "a"]);

  await user.click(await screen.findByRole("button", { name: "More actions for Flow b" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  expect(dialog.getByText(/One record is inside Flow b/)).toBeTruthy();
  await user.click(dialog.getByRole("button", { name: "Delete" }));
  expect(actions.deleteBlueprint).toHaveBeenCalledWith("acme", "b");
});

it("puts chosen existing records into a blueprint", async () => {
  const user = userEvent.setup();
  actions.loadModuleChoices.mockResolvedValue({ ok: true, value: choices });
  actions.findBlueprintRecords.mockResolvedValue({
    ok: true,
    value: {
      records: [
        { id: "1", name: "Ada", state: "New", stateLabel: "New" },
        { id: "2", name: "Grace", state: "New", stateLabel: "New" },
      ],
      total: 2,
    },
  });
  actions.moveBlueprintRecords.mockResolvedValue({ ok: true, value: 1 });
  show([blueprint("a")]);
  await user.click(screen.getByRole("tab", { name: "Filters" }));
  await user.selectOptions(screen.getByLabelText("Module"), "Leads");
  // Its first blueprint is chosen and the records come by themselves.
  await waitFor(() =>
    expect(actions.findBlueprintRecords).toHaveBeenCalledWith("acme", "a", "include", null, ""),
  );
  await user.click(await screen.findByRole("checkbox", { name: "Select Grace" }));
  await user.click(screen.getByRole("button", { name: "Include 1" }));
  expect(actions.moveBlueprintRecords).toHaveBeenCalledWith("acme", "a", "include", ["2"]);
  expect((await screen.findByRole("status")).textContent).toBe("One record entered the blueprint.");
  await user.click(screen.getByRole("button", { name: "Exclude" }));
  expect(screen.getByRole("heading", { name: "Exclude from Blueprint" })).toBeTruthy();
  await waitFor(() =>
    expect(actions.findBlueprintRecords).toHaveBeenLastCalledWith("acme", "a", "exclude", null, ""),
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect((screen.getByLabelText("Module") as HTMLSelectElement).value).toBe("");
  expect(screen.queryByRole("checkbox", { name: "Select Grace" })).toBeNull();
});

const DAY = 86_400;
const usageOf = (values: Partial<BlueprintUsage> = {}): BlueprintUsage => ({
  id: "a",
  name: "Flow a",
  module: "Leads",
  field: "Lead_Status",
  enabled: true,
  deleted: false,
  entered: 8,
  active: 2,
  completed: 4,
  left: 1,
  gone: 1,
  time: { count: 4, average: 3 * DAY + 7200, shortest: DAY, longest: 5 * DAY },
  states: [
    {
      value: "New",
      label: "New",
      active: 2,
      time: { count: 5, average: 90, shortest: 0, longest: 3600 },
    },
  ],
  transitions: [{ id: "t", name: "Call", count: 5, records: 3 }],
  ...values,
});
const rows = (name: string) =>
  within(screen.getAllByRole("region", { name }).at(-1) as HTMLElement)
    .getAllByRole("row")
    .slice(1)
    .map((row) => [...row.querySelectorAll("td, th")].map((cell) => cell.textContent));
const openReport = (name: string) => userEvent.click(screen.getByRole("button", { name }));

it("reports how records move through a blueprint", async () => {
  show([blueprint("a")], [usageOf(), usageOf({ id: "b", name: "Old", deleted: true, time: null })]);
  await userEvent.click(screen.getByRole("tab", { name: "Usage" }));
  expect(rows("Overall")).toEqual([
    ["Flow a", "Leads", "8", "2", "4", "1", "1", "3 days 2 hr"],
    ["Old (deleted)", "Leads", "8", "2", "4", "1", "1", "—"],
  ]);
  expect(rows("Time per state")).toEqual([["New", "2", "5", "1 min 30 sec", "0 sec", "1 hr"]]);
  expect(rows("Transition occurrences")).toEqual([["Call", "5", "3"]]);

  actions.loadBlueprintUsage.mockResolvedValue({
    ok: true,
    value: [usageOf({ transitions: [{ id: "t", name: "Call", count: 1, records: 1 }] })],
  });
  await openReport("Transition Occurrences");
  await userEvent.selectOptions(screen.getByLabelText("Period"), "last7");
  await waitFor(() => expect(rows("Transition occurrences")).toEqual([["Call", "1", "1"]]));
  expect(actions.loadBlueprintUsage).toHaveBeenCalledWith("acme", "last7");
});

it("lists the records of a blueprint and says which are not named", async () => {
  const none = { rows: [], more: 0, hidden: 0, deleted: 0 };
  const at = "2026-12-01T09:00:00.000Z";
  actions.loadBlueprintRecordUsage.mockResolvedValue({
    ok: true,
    value: {
      active: {
        rows: [
          {
            ...{ recordId: "1", name: "Ada", state: "New", stateLabel: "New" },
            ...{ enteredAt: at, since: at, steps: 2 },
          },
        ],
        ...{ more: 0, hidden: 3, deleted: 1 },
      },
      ...{ completed: none, states: none },
    },
  });
  show([blueprint("a")], [usageOf()]);
  await userEvent.click(screen.getByRole("tab", { name: "Usage" }));
  await openReport("Active Records in a Blueprint");
  const link = await screen.findByRole("link", { name: "Ada" });
  expect(link.getAttribute("href")).toBe("/crm/acme/tab/Leads/1");
  expect(screen.getByText("3 records you may not open are not listed.")).toBeTruthy();
  expect(screen.getByText("1 record was deleted since and is not listed.")).toBeTruthy();
  // How it is now has no period.
  expect(screen.queryByLabelText("Period")).toBeNull();

  actions.loadBlueprintModules.mockResolvedValue({ ok: false, message: "No access" });
  await openReport("Number of Records in a Blueprint");
  expect(await screen.findByText("No access")).toBeTruthy();
});
