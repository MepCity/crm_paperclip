import type { FieldDefinition } from "@crm/core/records";
import type { AssignmentThreshold } from "@crm/core/records/thresholds";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ThresholdForm } from "./threshold-form";
import { ThresholdList } from "./threshold-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    saveThreshold: vi.fn(),
    setThresholdActive: vi.fn(),
    deleteThreshold: vi.fn(),
    loadThresholdStats: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

const people = [
  { id: "ada", name: "Ada", email: "ada@example.test", role: "Sales", profile: "Standard" },
  { id: "grace", name: "Grace" },
  { id: "linus", name: "Linus" },
];
const threshold = (values: Partial<AssignmentThreshold> = {}): AssignmentThreshold => ({
  id: "one",
  revision: 2,
  module: "Leads",
  active: true,
  period: "week",
  users: [{ userId: "ada", max: 5 }],
  backlog: null,
  defaultAssigneeId: "linus",
  exemption: null,
  applyTo: { workflow: true, api: false },
  redistribution: null,
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "grace",
  updatedAt: "2026-12-01T21:30:00.000Z",
  checkedAt: "2026-12-01T21:30:00.000Z",
  lastUserId: null,
  ...values,
});
const city = {
  apiName: "City",
  label: "City",
  dataType: "text",
  views: {},
} as unknown as FieldDefinition;
const fields = Object.fromEntries(
  ["Leads", "Contacts", "Accounts", "Deals", "Cases"].map((name) => [
    name,
    { compared: [city], sorted: [city] },
  ]),
);

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions))
    action.mockResolvedValue({ status: "success", id: "one" });
});
const list = (thresholds: AssignmentThreshold[], language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>
        <ThresholdList orgSlug="acme" thresholds={thresholds} users={people} />
      </FormatProvider>
    </LanguageProvider>,
  );
const form = (value?: AssignmentThreshold) =>
  render(<ThresholdForm orgSlug="acme" threshold={value} fields={fields} people={people} />);

it("opens step by step and saves only once everything required is there", async () => {
  const user = userEvent.setup();
  form();
  const save = screen.getByRole("button", { name: "Save" });
  expect(save.hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "Choose users" })).toBeNull();
  await user.click(screen.getByRole("button", { name: /Module/ }));
  await user.click(await screen.findByRole("option", { name: "Deals" }));
  expect(screen.queryByLabelText("Default assignee")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Choose users" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Allocate" }).hasAttribute("disabled")).toBe(true);
  expect(dialog.getByText("ada@example.test")).toBeTruthy();
  await user.type(dialog.getByLabelText("Search users"), "gra");
  expect(dialog.queryByLabelText("Select Ada")).toBeNull();
  await user.click(dialog.getByLabelText("Select Grace"));
  await user.clear(dialog.getByLabelText("Search users"));
  await user.click(dialog.getByLabelText("Select Ada"));
  await user.click(dialog.getByRole("button", { name: "Allocate" }));

  expect(screen.getByLabelText<HTMLSelectElement>("Count per").value).toBe("day");
  await user.type(screen.getByLabelText("Limit of Ada"), "3");
  await user.type(screen.getByLabelText("Limit of Grace"), "4");
  expect(save.hasAttribute("disabled")).toBe(true);
  const assignee = screen.getByLabelText("Default assignee");
  expect(within(assignee).queryByRole("option", { name: "Ada" })).toBeNull();
  await user.selectOptions(assignee, "linus");
  expect(save.hasAttribute("disabled")).toBe(false);
  await user.click(screen.getByRole("switch", { name: /Backlog limit/ }));
  expect(save.hasAttribute("disabled")).toBe(true);
  await user.type(screen.getByLabelText(/Days after creation/), "10");
  await user.type(screen.getByLabelText("Most backlog records per person"), "2");
  await user.click(screen.getByRole("switch", { name: /Automatic redistribution/ }));
  await user.selectOptions(screen.getByLabelText("Order"), "City");
  await user.click(save);
  expect(actions.saveThreshold).toHaveBeenCalledWith(
    "acme",
    {
      module: "Deals",
      active: true,
      period: "day",
      users: [
        { userId: "grace", max: 4 },
        { userId: "ada", max: 3 },
      ],
      backlog: { ageDays: 10, max: 2, criteria: null },
      defaultAssigneeId: "linus",
      exemption: null,
      applyTo: { workflow: true, api: true },
      redistribution: {
        every: { amount: 1, unit: "hours" },
        to: "rule",
        longest: { amount: 1, unit: "days" },
        after: { kind: "rule" },
        orderBy: { field: "City", order: "asc" },
      },
    },
    undefined,
  );
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/assignment-thresholds"),
  );
});

it("edits a threshold in its module and shows what the server refused", async () => {
  const user = userEvent.setup();
  actions.saveThreshold.mockResolvedValue({
    status: "error",
    message: "Invalid",
    fieldErrors: { users: ["Some of these people are no longer members of the organization."] },
  });
  form(threshold({ users: [{ userId: "gone", max: 5 }] }));
  expect(screen.queryByRole("button", { name: /Module/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  await user.selectOptions(screen.getByLabelText("Count per"), "month");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(actions.saveThreshold).toHaveBeenCalledWith(
    "acme",
    expect.objectContaining({ period: "month", applyTo: { workflow: true, api: false } }),
    { id: "one", revision: 2 },
  );
  expect((await screen.findByRole("alert")).textContent).toContain("no longer members");
  expect(screen.getByText("No longer a member")).toBeTruthy();
});

it("filters by module, state and person", async () => {
  const user = userEvent.setup();
  list([
    threshold(),
    threshold({ id: "two", module: "Deals", active: false, users: [{ userId: "grace", max: 1 }] }),
  ]);
  const names = () =>
    screen.queryAllByRole("link", { name: /^(Ada|Grace)$/ }).map((a) => a.textContent);
  expect(names()).toEqual(["Ada", "Grace"]);
  await user.selectOptions(screen.getByLabelText("Filter by status"), "inactive");
  expect(names()).toEqual(["Grace"]);
  await user.selectOptions(screen.getByLabelText("Filter by module"), "Leads");
  expect(screen.getByText("No threshold matches.")).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("Filter by module"), "");
  await user.selectOptions(screen.getByLabelText("Filter by status"), "all");
  await user.type(screen.getByLabelText("Search users"), "ADA");
  expect(names()).toEqual(["Ada"]);
});

it("confirms before switching off or deleting, not before switching on", async () => {
  const user = userEvent.setup();
  list([
    threshold(),
    threshold({ id: "two", active: false, users: [{ userId: "grace", max: 1 }] }),
  ]);
  await user.click(screen.getByRole("switch", { name: "Threshold of Grace is active" }));
  expect(actions.setThresholdActive).toHaveBeenCalledWith("acme", "two", true);
  await user.click(screen.getByRole("switch", { name: "Threshold of Ada is active" }));
  expect(actions.setThresholdActive).toHaveBeenCalledTimes(1);
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Switch off" }),
  );
  await waitFor(() =>
    expect(actions.setThresholdActive).toHaveBeenLastCalledWith("acme", "one", false),
  );
  await user.click(screen.getByRole("button", { name: "Delete threshold of Ada" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(actions.deleteThreshold).toHaveBeenCalledWith("acme", "one"));
});

it("shows the counts of a threshold in Turkish", async () => {
  const user = userEvent.setup();
  actions.loadThresholdStats.mockResolvedValue({
    status: "success",
    stats: {
      waiting: 7,
      users: [
        {
          userId: "ada",
          allow: false,
          reason: "limit_reached",
          remaining: 0,
          assigned: 5,
          max: 5,
          backlog: 0,
          maxBacklog: null,
        },
      ],
    },
  });
  list([threshold()], "tr");
  expect(screen.getByRole("link", { name: "Eşikler" }).getAttribute("aria-current")).toBe("page");
  await user.click(screen.getByRole("button", { name: "Ada istatistikleri" }));
  expect(await screen.findByText("Varsayılan atananda bekleyen kayıt: 7")).toBeTruthy();
  expect(within(screen.getByRole("dialog")).getByRole("cell", { name: "Ada" })).toBeTruthy();
});
