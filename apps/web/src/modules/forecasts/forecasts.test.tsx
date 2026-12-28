import type { Forecast } from "@crm/core/forecasts";
import type { ForecastSettings } from "@crm/core/forecasts/model";
import type { ForecastNode } from "@crm/core/forecasts/tree";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { ForecastForm } from "./forecast-form";
import { ForecastScreen } from "./forecast-screen";
import { ForecastsScreen } from "./forecasts-screen";
import { HierarchyTable } from "./hierarchy-table";
import type { ForecastActions, ForecastLine } from "./port";

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const done = { status: "success", value: undefined } as const;
const actions = () => ({
  previewSettings: vi.fn<ForecastActions["previewSettings"]>(async () => ({
    status: "success",
    value: { deleted: 0, archived: 0 },
  })),
  saveSettings: vi.fn<ForecastActions["saveSettings"]>(async () => done),
  create: vi.fn<ForecastActions["create"]>(async () => ({ status: "success", value: "f9" })),
  update: vi.fn<ForecastActions["update"]>(async () => done),
  remove: vi.fn<ForecastActions["remove"]>(async () => done),
  setTargets: vi.fn<ForecastActions["setTargets"]>(async () => done),
  lock: vi.fn<ForecastActions["lock"]>(async () => done),
  propose: vi.fn<ForecastActions["propose"]>(async () => done),
  decide: vi.fn<ForecastActions["decide"]>(async () => done),
});
const node = (
  id: string,
  name: string,
  kind: ForecastNode["kind"],
  patch: Partial<ForecastNode> = {},
): ForecastNode => ({
  id,
  name,
  kind,
  figures: { closed: { count: 2, value: 300 }, pipeline: { count: 1, value: 50 } },
  target: { amount: null, proposed: null, status: null },
  split: null,
  children: [],
  editable: true,
  own: false,
  ...patch,
});
const amount = (value: number) => ({ amount: value, proposed: null, status: null });
const tree = node("company", "", "company", {
  target: amount(1000),
  split: 900,
  children: [
    node("user:ada", "Ada", "user", { target: amount(400) }),
    node("user:bob", "Bob", "user", { target: amount(500) }),
  ],
});
const settings: ForecastSettings = {
  model: "top_down",
  revenueField: "Amount",
  quantity: true,
  categories: {},
  stages: {},
  updatedBy: "u1",
  updatedAt: "2026-12-01T09:00:00.000Z",
};
const forecast: Forecast = {
  hierarchy: "roles",
  split: "none",
  id: "f1",
  name: "Sales",
  model: "top_down",
  measure: "revenue",
  revenueField: "Amount",
  unit: "quarter",
  year: 2026,
  number: 4,
  from: "2026-10-01",
  to: "2026-12-31",
  criteria: null,
  locked: false,
  state: "active",
  currency: "EUR",
  categories: {},
  tree,
};
const line: ForecastLine = {
  ...forecast,
  target: 1000,
  mismatch: 900,
  achieved: { count: 2, value: 300 },
  open: { count: 1, value: 50 },
};
const list = (props: Partial<ComponentProps<typeof ForecastsScreen>> = {}) => (
  <ForecastsScreen
    orgSlug="demo"
    settings={settings}
    stages={[{ value: "Qualification", label: "Qualification", category: "pipeline" }]}
    byTerritory={false}
    splits={[]}
    fiscal={{ settings: { kind: "standard", startMonth: 1, yearName: "start" }, updatedBy: null }}
    lines={[line]}
    years={[2026]}
    hasArchived={false}
    hierarchy={tree}
    filter={{ measure: "", year: "", node: "company", archived: false }}
    administrator
    manages
    actions={actions()}
    {...props}
  />
);

it("shows both Turkish descriptions on the forecast start page", () => {
  render(<LanguageProvider language="tr">{list({ settings: null })}</LanguageProvider>);
  expect(
    screen.getByText("Satışları motive etmek için kuruluşunuzdaki kullanıcıları hedefleyin."),
  ).toBeTruthy();
  expect(
    screen.getByText(
      "Tahmin dönemi için ayrılan hedef üzerinden herhangi bir zamanda kullanıcının tüm başarılarını görüntüleyin.",
    ),
  ).toBeTruthy();
});

it("offers the configuration only to an administrator", async () => {
  const view = render(list({ settings: null, administrator: false, manages: false }));
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.queryByRole("button", { name: "Configure Now" })).toBeNull();
  expect(screen.getByText("An administrator has to configure forecasts first.")).toBeTruthy();
  view.rerender(list({ settings: null }));
  await userEvent.click(screen.getByRole("button", { name: "Configure Now" }));
  expect(screen.getByRole("dialog", { name: "Forecast Configuration" })).toBeTruthy();
});

it("saves a new category for a stage", async () => {
  const user = userEvent.setup();
  const calls = actions();
  render(list({ settings: null, actions: calls }));
  await user.click(screen.getByRole("button", { name: "Configure Now" }));
  await user.click(screen.getByText("Deal Revenue", { exact: true }));
  expect(screen.getByRole("checkbox", { name: "Deal Revenue" })).toHaveProperty("checked", true);
  await user.selectOptions(screen.getByLabelText("Select Field"), "Expected Revenue");
  await user.click(screen.getByRole("button", { name: "Add Category" }));
  await user.type(screen.getByRole("textbox", { name: "Name of Custom 1" }), "Likely");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Category of Qualification" }),
    "Likely",
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls.saveSettings).toHaveBeenCalled());
  expect(calls.saveSettings.mock.calls[0]).toEqual([
    {
      model: "top_down",
      hierarchy: "roles",
      revenueField: "Expected_Revenue",
      quantity: false,
      split: "none",
      categories: { custom_1: "Likely" },
      stages: { Qualification: "custom_1" },
    },
    { deleted: 0, archived: 0 },
  ]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("says what a new configuration deletes before it is saved", async () => {
  const user = userEvent.setup();
  const calls = actions();
  const effect = { deleted: 2, archived: 1 };
  calls.previewSettings.mockResolvedValue({ status: "success", value: effect });
  render(list({ actions: calls }));
  await user.click(screen.getByRole("button", { name: "Configure" }));
  await user.click(screen.getByRole("radio", { name: "Bottom-up" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  const warning = await screen.findByRole("alertdialog");
  expect(warning.textContent).toContain("2 current and future forecasts will be deleted");
  expect(warning.textContent).toContain("1 completed forecast will be archived");
  expect(calls.saveSettings).not.toHaveBeenCalled();
  await user.click(within(warning).getByRole("button", { name: "Save Changes" }));
  await waitFor(() =>
    expect(calls.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ model: "bottom_up" }),
      effect,
    ),
  );
});

it("lists a forecast with its gap and filters by address", async () => {
  const user = userEvent.setup();
  render(list({ filter: { measure: "", year: "2026", node: "user:ada", archived: false } }));
  const row = screen.getByRole("row", { name: /Q4 2026/ });
  expect(row.textContent).toContain("30%");
  expect(row.textContent).toMatch(/700/);
  expect(row.textContent).toContain("Targets do not match");
  expect(within(row).getByRole("link", { name: "Q4 2026" }).getAttribute("href")).toBe(
    "/crm/demo/tab/Forecasts/f1?node=user%3Aada",
  );
  await user.selectOptions(screen.getByRole("combobox", { name: "Forecast Type" }), "quantity");
  expect(push).toHaveBeenCalledWith(
    "/crm/demo/tab/Forecasts?measure=quantity&year=2026&node=user%3Aada",
  );
});

it("hides what a member may not do", () => {
  render(list({ administrator: false, manages: false }));
  for (const name of ["Create Forecast", "Edit", "Clone"])
    expect(screen.queryByRole("link", { name })).toBeNull();
  for (const name of ["Configure", "Delete"])
    expect(screen.queryByRole("button", { name })).toBeNull();
});

it("asks before a forecast is deleted", async () => {
  const user = userEvent.setup();
  const calls = actions();
  render(list({ actions: calls }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = screen.getByRole("alertdialog", { name: "Delete Sales Q4 2026?" });
  expect(calls.remove).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(calls.remove).toHaveBeenCalledWith("f1"));
});

const form = (props: Partial<ComponentProps<typeof ForecastForm>> = {}) => (
  <StrictMode>
    <ForecastForm
      orgSlug="demo"
      settings={settings}
      hierarchy={tree}
      currency="EUR"
      today="2026-12-23"
      fields={[]}
      users={[]}
      mode="create"
      actions={actions()}
      {...props}
    />
  </StrictMode>
);

it("creates a forecast although its targets do not match, and opens it", async () => {
  const user = userEvent.setup();
  const calls = actions();
  const blank = node("company", "", "company", {
    children: [node("user:ada", "Ada", "user"), node("user:bob", "Bob", "user")],
  });
  render(form({ actions: calls, hierarchy: blank }));
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  await user.selectOptions(screen.getByRole("combobox", { name: "Period" }), "Quarterly");
  await user.type(screen.getByRole("textbox", { name: "Forecast Name" }), "Sales");
  expect(screen.getByText("Shown as Sales Q4 2026")).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Target of Company" }), "1000");
  await user.type(screen.getByRole("textbox", { name: "Target of Ada" }), "300");
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Apply to all peers" }));
  expect(screen.getByRole("textbox", { name: "Target of Bob" })).toHaveProperty("value", "300");
  expect(screen.getByRole("status").textContent).toContain("can still be saved");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/crm/demo/tab/Forecasts/f9"));
  expect(calls.create).toHaveBeenCalledWith({
    name: "Sales",
    measure: "revenue",
    unit: "quarter",
    year: 2026,
    number: 4,
    criteria: null,
    targets: { company: 1000, "user:ada": 300, "user:bob": 300 },
  });
});

it("copies a forecast to the next period with its targets", async () => {
  const user = userEvent.setup();
  const calls = actions();
  const blank = node("company", "", "company", {
    children: [node("user:ada", "Ada", "user"), node("user:bob", "Bob", "user")],
  });
  render(form({ actions: calls, hierarchy: blank, mode: "clone", source: forecast }));
  expect(screen.getByText("Shown as Sales Q1 2027")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls.create).toHaveBeenCalled());
  expect(calls.create.mock.calls[0]?.[0]).toMatchObject({
    year: 2027,
    number: 1,
    targets: { company: 1000, "user:ada": 400, "user:bob": 500 },
  });
});

it("changes only the name and the deals of a forecast", async () => {
  const user = userEvent.setup();
  const calls = actions();
  render(form({ actions: calls, mode: "edit", source: forecast }));
  expect(screen.queryByRole("combobox", { name: "Fiscal Year" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Target of Company" })).toBeNull();
  await user.type(screen.getByRole("textbox", { name: "Forecast Name" }), " EU");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/crm/demo/tab/Forecasts/f1"));
  expect(calls.update).toHaveBeenCalledWith("f1", { name: "Sales EU", criteria: null });
});

const page = (props: Partial<ComponentProps<typeof ForecastScreen>> = {}) => (
  <ForecastScreen orgSlug="demo" forecast={forecast} manages actions={actions()} {...props} />
);

it("sets targets of a running forecast and keeps them when they are refused", async () => {
  const user = userEvent.setup();
  const calls = actions();
  calls.setTargets.mockResolvedValueOnce({ status: "error", message: "The period has ended." });
  render(page({ actions: calls }));
  await user.click(screen.getByRole("button", { name: "Edit Targets" }));
  const ada = screen.getByRole("textbox", { name: "Target of Ada" });
  await user.clear(ada);
  await user.type(ada, "500");
  await user.click(screen.getByRole("button", { name: "Save Targets" }));
  expect((await screen.findByRole("alert")).textContent).toBe("The period has ended.");
  await user.click(screen.getByRole("button", { name: "Save Targets" }));
  await screen.findByRole("button", { name: "Edit Targets" });
  expect(calls.setTargets).toHaveBeenLastCalledWith("f1", { "user:ada": 500 });
});

it("leaves a completed forecast as it was", () => {
  render(page({ forecast: { ...forecast, state: "completed" } }));
  expect(screen.getByText(/^The period ended on/)).toBeTruthy();
  for (const name of ["Edit Targets", "Lock Targets"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
});

it("answers a proposal with the value that was seen", async () => {
  const user = userEvent.setup();
  const calls = actions();
  const proposed = node("user:ada", "Ada", "user", {
    target: { amount: null, proposed: 250, status: "submitted" },
  });
  const waiting = { ...tree, children: [proposed] };
  render(page({ actions: calls, forecast: { ...forecast, model: "bottom_up", tree: waiting } }));
  await user.click(screen.getByRole("button", { name: "Approve the target of Ada" }));
  expect(calls.decide).toHaveBeenCalledWith("f1", {
    node: "user:ada",
    approve: true,
    proposed: 250,
  });
});

it("lets a person propose their own target", async () => {
  const user = userEvent.setup();
  const calls = actions();
  const own = node("user:ada", "Ada", "user", { editable: false, own: true });
  render(
    page({
      actions: calls,
      manages: false,
      forecast: { ...forecast, model: "bottom_up", tree: own },
    }),
  );
  await user.type(screen.getByRole("textbox", { name: "My Target" }), "250");
  await user.click(screen.getByRole("button", { name: "Submit" }));
  await waitFor(() => expect(calls.propose).toHaveBeenCalledWith("f1", 250, "user:ada"));
});

it("lists the deals behind a number without the fields that are hidden", () => {
  render(
    page({
      drill: {
        node: "user:ada",
        category: "closed",
        page: 1,
        pageSize: 50,
        result: {
          deals: [
            {
              id: "9",
              name: "Big one",
              owner: "ada",
              ownerName: "Ada",
              stage: "Closed Won",
              stageValue: "Closed Won",
              closingDate: "2026-11-02",
              category: "closed",
              value: 300,
            },
            {
              ...{ id: "", name: "", owner: "", ownerName: null, stage: "", stageValue: "" },
              ...{ closingDate: "", category: "closed", value: 40, closed: true },
            },
          ],
          count: 2,
          value: 340,
          hidden: ["Stage"],
        },
      },
    }),
  );
  const deals = screen.getByRole("region", { name: "Deals of Ada" });
  expect(within(deals).getByRole("link", { name: "Big one" }).getAttribute("href")).toBe(
    "/crm/demo/tab/Deals/9",
  );
  const hidden = within(deals).getByRole("row", { name: /A deal you cannot open/ });
  expect(within(hidden).queryByRole("link")).toBeNull();
  expect(hidden.textContent).toContain("40");
  expect(within(deals).queryByRole("columnheader", { name: "Stage" })).toBeNull();
  expect(within(deals).queryByText("Closed Won")).toBeNull();
});

it("offers territories only where there are some, and proposes a target in each", async () => {
  const calls = actions();
  const view = render(list({ settings: null, actions: calls }));
  await userEvent.click(screen.getByRole("button", { name: "Configure Now" }));
  expect(screen.getByRole("radio", { name: "Territory" })).toHaveProperty("disabled", true);
  view.unmount();
  render(list({ settings: null, actions: calls, byTerritory: true }));
  await userEvent.click(screen.getByRole("button", { name: "Configure Now" }));
  await userEvent.click(screen.getByRole("radio", { name: "Territory" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Deal Quantity" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(calls.saveSettings.mock.calls[0]?.[0]).toMatchObject({ hierarchy: "territories" }),
  );
  cleanup();
  const own = (territory: string) =>
    node(`role:${territory}`, territory, "role", {
      children: [node(`user:ada@${territory}`, "Ada", "user", { editable: false, own: true })],
    });
  const mine: Forecast = {
    ...forecast,
    ...{ hierarchy: "territories", model: "bottom_up", state: "active", locked: false },
    tree: node("scope", "", "scope", { children: [own("North"), own("South")] }),
  };
  render(<ForecastScreen orgSlug="acme" forecast={mine} manages={false} actions={calls} />);
  await userEvent.type(screen.getByRole("textbox", { name: "My target in South" }), "5");
  await userEvent.click(screen.getAllByRole("button", { name: "Submit" })[1] as HTMLElement);
  await waitFor(() => expect(calls.propose).toHaveBeenCalledWith("f1", 5, "user:ada@South"));
});

it("names teams instead of roles where managers decide", () => {
  const team = node("team:ada", "Ada", "team", { children: tree.children });
  const view = render(list({ hierarchy: team }));
  expect(screen.getByRole("combobox", { name: "Team or user" })).toBeTruthy();
  view.rerender(list());
  expect(screen.getByRole("combobox", { name: "Role or user" })).toBeTruthy();
  view.rerender(
    <HierarchyTable
      {...{ root: team, hierarchy: "roles", measure: "revenue", currency: "EUR" }}
      {...{ categories: {}, editing: false }}
    />,
  );
  expect(screen.getByRole("columnheader", { name: "Team or user" })).toBeTruthy();
});
