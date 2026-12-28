import type { StoredWorkflowRule } from "@crm/core/automation/model";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { AssignmentEditor } from "./assignment-editor";
import { RuleList } from "./rule-list";
import type { EditorChoices } from "./types";
import { WorkflowEditor } from "./workflow-editor";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    saveWorkflowRule: vi.fn(),
    saveAssignmentRule: vi.fn(),
    setRuleActive: vi.fn(),
    deleteRule: vi.fn(),
    cloneRule: vi.fn(),
    reorderRules: vi.fn(),
    setWebhookDelivery: vi.fn(),
    loadRuns: vi.fn(),
  },
}));
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ orgSlug: "acme" }),
  useSearchParams: () => new URLSearchParams(address.query),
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
    field("Last_Name", "text"),
    field("City", "text"),
    field("Annual_Revenue", "currency"),
    field("Lead_Status", "picklist", {
      picklist: [
        { storedValue: "New", displayValue: "New" },
        { storedValue: "Contacted", displayValue: "Contacted" },
      ] as never,
    }),
    field("Created_Time", "datetime", { readOnly: true }),
  ],
  users: [
    { id: "ada", name: "Ada" },
    { id: "grace", name: "Grace" },
  ],
  roles: [{ id: "sales", name: "Sales" }],
  groups: [],
  assignmentRules: [{ id: "web", name: "Web leads" }],
  emailTemplates: [{ id: "0192f0aa-1111-7222-8333-444455556666", name: "Welcome" }],
  taskFields: [],
};
const rule = (id: string, values: Partial<StoredWorkflowRule> = {}): StoredWorkflowRule => ({
  id,
  revision: 3,
  module: "Leads",
  name: `Rule ${id}`,
  description: "",
  active: true,
  position: 1,
  trigger: { kind: "record", on: "create", repeat: true },
  branches: [
    {
      criteria: null,
      actions: [{ kind: "field_update", field: "City", value: "Bursa" }],
      scheduled: [],
    },
  ],
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T21:30:00.000Z",
  ...values,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true, value: "id" });
});
afterEach(cleanup);

it("shows a due-days field error and saves only a whole number in the allowed range", async () => {
  const user = userEvent.setup();
  render(
    <WorkflowEditor
      orgSlug="acme"
      choices={choices}
      start={{ name: "Follow up", description: "" }}
    />,
  );
  await user.selectOptions(screen.getByLabelText("Instant actions: + Add action"), "create_task");
  await user.type(screen.getByLabelText("Subject"), "Follow up");
  const days = screen.getByRole("textbox", { name: "Due date: days after the rule runs" });
  const save = screen.getByRole("button", { name: "Save" });
  for (const value of ["letters", "1.5", "366", "-366"]) {
    await user.clear(days);
    await user.type(days, value);
    await user.click(save);
    expect(days.getAttribute("aria-invalid")).toBe("true");
    const message = document.getElementById(days.getAttribute("aria-describedby") ?? "");
    expect(message?.textContent).toBe("Enter a whole number from -365 to 365.");
    expect(actions.saveWorkflowRule).not.toHaveBeenCalled();
  }
  await user.clear(days);
  await user.type(days, "365");
  await user.click(save);
  expect(actions.saveWorkflowRule).toHaveBeenCalledWith(
    "acme",
    expect.objectContaining({
      branches: [
        expect.objectContaining({ actions: [expect.objectContaining({ dueInDays: 365 })] }),
      ],
    }),
    undefined,
  );
});

it("builds a rule by clicking and sends exactly what was entered", async () => {
  const user = userEvent.setup();
  render(
    <WorkflowEditor orgSlug="acme" choices={choices} start={{ name: "Hot", description: "" }} />,
  );
  await user.selectOptions(screen.getByLabelText("Execute this rule based on"), "field");
  await user.selectOptions(screen.getByLabelText("Changed field 1"), "Lead_Status");
  await user.selectOptions(screen.getByLabelText("How field 1 changes"), "value");
  await user.selectOptions(screen.getByLabelText("New value of field 1"), "Contacted");

  const condition = within(screen.getByRole("region", { name: "Condition 1" }));
  await user.click(condition.getByLabelText("Records matching certain conditions"));
  await user.click(condition.getByRole("button", { name: "+ Add condition" }));
  await user.selectOptions(condition.getByLabelText("Field 1"), "City");
  await user.type(condition.getByLabelText("Value 1"), "Bursa");
  await user.selectOptions(condition.getByLabelText("Field 2"), "Lead_Status");
  await user.selectOptions(condition.getByLabelText("Value 2"), "New");
  await user.clear(condition.getByLabelText("Criteria pattern"));
  await user.type(condition.getByLabelText("Criteria pattern"), "1 or 2");

  await user.selectOptions(condition.getByLabelText("Instant actions: + Add action"), "add_tags");
  await user.type(condition.getByLabelText("Tags, separated by commas"), "Hot, VIP,");
  await user.selectOptions(
    condition.getByLabelText("Instant actions: + Add action"),
    "assign_owner",
  );
  await user.selectOptions(condition.getByLabelText("New owner"), "rule:web");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(actions.saveWorkflowRule).toHaveBeenCalledWith(
    "acme",
    {
      module: "Leads",
      name: "Hot",
      description: "",
      active: true,
      trigger: {
        kind: "field",
        match: "any",
        fields: [{ field: "Lead_Status", to: "Contacted" }],
        repeat: true,
      },
      branches: [
        {
          criteria: {
            rows: [
              { field: "City", comparator: "equal", value: "Bursa" },
              { field: "Lead_Status", comparator: "equal", value: "New" },
            ],
            pattern: "1 or 2",
          },
          actions: [
            { kind: "add_tags", tags: ["Hot", "VIP"] },
            { kind: "assign_owner", to: { kind: "rule", id: "web" } },
          ],
          scheduled: [],
        },
      ],
    },
    undefined,
  );
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/crm/acme/settings/workflow-rules/id"),
  );
});

it("takes a Turkish number and offers only writable fields to a field update", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={{ ...DEFAULT_FORMAT, locale: "tr-TR" }}>
        <WorkflowEditor
          orgSlug="acme"
          choices={choices}
          start={{ name: "Ciro", description: "" }}
        />
      </FormatProvider>
    </LanguageProvider>,
  );
  await user.selectOptions(screen.getByLabelText("Anlık Eylemler: + Eylem ekle"), "field_update");
  const target = screen.getByLabelText("Alan");
  expect(within(target).queryByRole("option", { name: /Created|Oluştur/ })).toBeNull();
  await user.selectOptions(target, "Annual_Revenue");
  await user.type(screen.getByLabelText("Değer"), "1.234,5");
  await user.click(screen.getByLabelText("Belirli koşullara uyan kayıtlar"));
  await user.selectOptions(screen.getByLabelText("1. alan"), "Annual_Revenue");
  await user.type(screen.getByLabelText("1. değer"), "2.500,50");
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Kaydet" }));
  expect(actions.saveWorkflowRule.mock.calls[0]?.[1].branches[0]).toMatchObject({
    criteria: { rows: [{ field: "Annual_Revenue", value: 2500.5 }] },
    actions: [{ kind: "field_update", field: "Annual_Revenue", value: 1234.5 }],
  });
});

it("uses an email template instead of the two texts, and back", async () => {
  const user = userEvent.setup();
  render(
    <WorkflowEditor orgSlug="acme" choices={choices} start={{ name: "Mail", description: "" }} />,
  );
  await user.selectOptions(screen.getByLabelText("Instant actions: + Add action"), "email");
  await user.type(screen.getByLabelText("Subject"), "Hi");
  await user.selectOptions(screen.getByLabelText("Email template"), "Welcome");
  expect(screen.queryByLabelText("Subject")).toBeNull();
  expect(screen.getByText(/records this email as not sent/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  const action = () => vi.mocked(actions.saveWorkflowRule).mock.lastCall?.[1];
  expect(action()).toMatchObject({
    branches: [{ actions: [{ kind: "email", templateId: choices.emailTemplates[0]?.id }] }],
  });
  await user.selectOptions(screen.getByLabelText("Email template"), "");
  expect(screen.getByLabelText<HTMLInputElement>("Subject").value).toBe("");
});

it("offers a deleted record only what does not need it", async () => {
  const user = userEvent.setup();
  render(
    <WorkflowEditor orgSlug="acme" choices={choices} start={{ name: "x", description: "" }} />,
  );
  await user.selectOptions(screen.getByLabelText("Record action"), "delete");
  const offered = within(screen.getByLabelText("Instant actions: + Add action"))
    .getAllByRole("option")
    .map((option) => option.textContent);
  expect(offered).toEqual([
    "+ Add action",
    "Create task",
    "In-app notification",
    "Email notification",
    "Webhook",
  ]);
  expect(screen.queryByText("Scheduled actions")).toBeNull();
});

it("says where a refused rule is wrong and keeps what was typed", async () => {
  const user = userEvent.setup();
  actions.saveWorkflowRule.mockResolvedValue({
    ok: false,
    code: "invalid",
    fields: {
      "branches.0.criteria": ["pattern_mixed"],
      "branches.1.scheduled.0.actions.2": ["required"],
    },
  });
  render(<WorkflowEditor orgSlug="acme" choices={choices} rule={rule("a")} />);
  const name = screen.getByLabelText("Rule Name");
  await user.clear(name);
  await user.type(name, "Changed");
  await user.click(screen.getByRole("button", { name: "Save" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Condition 1, Criteria pattern: the pattern must use");
  expect(alert.textContent).toContain(
    "Condition 2, Scheduled actions 1, Action 3: this cannot be empty",
  );
  expect((name as HTMLInputElement).value).toBe("Changed");
  expect(actions.saveWorkflowRule.mock.calls[0]?.[2]).toEqual({ id: "a", revision: 3 });
});

it("shows in the log what was not sent, and why", async () => {
  render(
    <FormatProvider format={DEFAULT_FORMAT}>
      <WorkflowEditor
        orgSlug="acme"
        choices={choices}
        rule={rule("a")}
        runs={[
          {
            id: "run",
            ruleId: "a",
            ruleName: "Rule a",
            module: "Leads",
            recordId: "7",
            recordLabel: "Yılmaz",
            trigger: "create",
            branch: 0,
            status: "not_sent",
            reason: null,
            actions: [
              {
                action: { kind: "email", recipients: [], subject: "Hi", body: "" },
                state: "not_sent",
                reason: "no_mail_account",
                detail: "Ada",
              },
            ],
            scheduled: false,
            dueAt: null,
            createdAt: "2026-12-01T21:30:00.000Z",
            finishedAt: "2026-12-01T21:30:00.000Z",
          },
        ]}
      />
    </FormatProvider>,
  );
  const log = within(screen.getByRole("region", { name: "Execution log" }));
  expect(log.getByText(/no mail account is connected: Ada/)).toBeTruthy();
  // 21:30 UTC is already the next day in Istanbul.
  expect(log.getByText(/2.*12:30/)).toBeTruthy();
  expect(log.getByRole("link", { name: "Yılmaz" }).getAttribute("href")).toContain("/Leads/7");
});

const choose = async (user: ReturnType<typeof userEvent.setup>, rule: string, action: string) => {
  await user.click(screen.getByRole("button", { name: `More actions for ${rule}` }));
  await user.click(screen.getByRole("menuitem", { name: action }));
};

it("counts the actions and finds rules by name and state", async () => {
  const user = userEvent.setup();
  render(
    <RuleList
      orgSlug="acme"
      kind="workflow"
      rules={[rule("a"), rule("b", { active: false })]}
      users={choices.users}
    />,
  );
  const actionCount = () => screen.getAllByRole("cell")[3]?.textContent;
  expect(actionCount()).toMatch(/^\d+$/);
  await user.click(screen.getByRole("button", { name: "Filter by status Status" }));
  await user.click(screen.getByRole("option", { name: "Inactive" }));
  expect(screen.queryByText("Rule a")).toBeNull();
  await user.type(screen.getByRole("searchbox", { name: "Search" }), "rule a");
  expect(screen.getByText("No rules yet.")).toBeTruthy();
});

it("puts the workflow description in a keyboard tooltip and shows the list execution wording", async () => {
  const user = userEvent.setup();
  const description = "Checks the selected module";
  render(
    <LanguageProvider language="tr">
      <RuleList
        orgSlug="acme"
        kind="workflow"
        rules={[
          rule("a", {
            description,
            trigger: { kind: "record", on: "create_or_edit", repeat: false },
          }),
        ]}
        users={[]}
      />
    </LanguageProvider>,
  );
  const link = screen.getByRole("link", { name: "Rule a" });
  expect(screen.queryByText(description)).toBeNull();
  expect(screen.getByRole("cell", { name: "Oluştur veya Düzenle" })).toBeTruthy();
  for (let index = 0; index < 10 && document.activeElement !== link; index++) {
    await user.tab();
  }
  expect(document.activeElement).toBe(link);
  expect((await screen.findByRole("tooltip")).textContent).toBe(description);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("switches, clones, reorders and deletes from the list", async () => {
  const user = userEvent.setup();
  render(
    <RuleList
      orgSlug="acme"
      kind="workflow"
      rules={[rule("a"), rule("b"), rule("c", { module: "Deals" })]}
      users={choices.users}
    />,
  );
  await user.click(screen.getByRole("switch", { name: "Rule a is active" }));
  expect(actions.setRuleActive).toHaveBeenCalledWith("acme", "workflow", "a", false);
  await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  await choose(user, "Rule b", "Clone");
  expect(actions.cloneRule).toHaveBeenCalledWith("acme", "workflow", "b", "Copy of Rule b");

  const reorder = () => screen.getByRole("button", { name: "Reorder Rules" });
  expect(reorder().getAttribute("aria-disabled")).toBe("true");
  expect(reorder().title).toContain("Choose a module first");
  await user.click(screen.getByRole("button", { name: "Filter by module All" }));
  await user.click(screen.getByRole("option", { name: "Leads" }));
  expect(screen.queryByText("Rule c")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Reorder Rules" }));
  await user.click(screen.getByRole("button", { name: "Move Rule b up" }));
  await user.click(screen.getByRole("button", { name: "Save order" }));
  expect(actions.reorderRules).toHaveBeenCalledWith("acme", "Leads", ["b", "a"]);

  await screen.findByRole("button", { name: "More actions for Rule a" });
  await choose(user, "Rule a", "Delete");
  expect(actions.deleteRule).not.toHaveBeenCalled();
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
  );
  expect(actions.deleteRule).toHaveBeenCalledWith("acme", "workflow", "a");
});

it("asks for module and name before the editor opens", async () => {
  const user = userEvent.setup();
  render(<RuleList orgSlug="acme" kind="assignment" rules={[]} users={[]} />);
  await user.click(screen.getByRole("button", { name: "Create Assignment Rule" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(true);
  await user.selectOptions(dialog.getByLabelText("Module"), "Deals");
  await user.type(dialog.getByLabelText("Rule Name"), "Big & new");
  await user.click(dialog.getByRole("button", { name: "Next" }));
  expect(router.push).toHaveBeenCalledWith(
    "/crm/acme/settings/assignment-rules/new?module=Deals&name=Big+%26+new&description=",
  );
});

it("opens for the module the reader comes from", async () => {
  const user = userEvent.setup();
  address.query = "module=Leads";
  onTestFinished(() => {
    address.query = "";
  });
  const { rerender } = render(<RuleList orgSlug="acme" kind="assignment" rules={[]} users={[]} />);
  const filter = () => screen.getByRole("button", { name: /^Filter by module/ }).textContent;
  expect(filter()).toBe("Leads");
  await user.click(screen.getByRole("button", { name: "Create Assignment Rule" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect((dialog.getByLabelText("Module") as HTMLSelectElement).value).toBe("Leads");
  address.query = "module=x";
  rerender(<RuleList key="other" orgSlug="acme" kind="assignment" rules={[]} users={[]} />);
  expect(filter()).toBe("All Modules");
});

it("sends assignment entries in the order shown", async () => {
  const user = userEvent.setup();
  render(
    <AssignmentEditor orgSlug="acme" choices={choices} start={{ name: "Web", description: "" }} />,
  );
  const entry = (count: number) =>
    within(screen.getByRole("region", { name: `Rule entry ${count}` }));
  await user.selectOptions(entry(1).getByLabelText("Assign to: Add recipient"), "role:sales");
  await user.click(screen.getByRole("button", { name: "+ Add rule entry" }));
  await user.click(entry(2).getByLabelText("Records matching certain conditions"));
  await user.selectOptions(entry(2).getByLabelText("Field 1"), "City");
  await user.type(entry(2).getByLabelText("Value 1"), "Bursa");
  await user.selectOptions(entry(2).getByLabelText("Assign to: Add recipient"), "user:ada");
  await user.selectOptions(entry(2).getByLabelText("Assign to: Add recipient"), "user:grace");
  await user.click(screen.getByRole("button", { name: "Move entry 2 up" }));
  await user.selectOptions(screen.getByLabelText(/Default owner/), "grace");
  await user.click(screen.getByRole("button", { name: "Save" }));
  const [, input] = actions.saveAssignmentRule.mock.calls[0] ?? [];
  expect(input).toMatchObject({
    module: "Leads",
    defaultOwnerId: "grace",
    entries: [
      {
        criteria: { rows: [{ field: "City", value: "Bursa" }], pattern: "1" },
        recipients: [
          { kind: "user", id: "ada" },
          { kind: "user", id: "grace" },
        ],
      },
      { criteria: null, recipients: [{ kind: "role", id: "sales" }] },
    ],
  });
});

/** Every control and region has a name of its own to be announced by. */
function expectNames() {
  for (const role of ["button", "combobox", "textbox", "radio", "switch", "link", "region"])
    expect(screen.queryAllByRole(role, { name: /\S/ })).toEqual(screen.queryAllByRole(role));
}
const focused = () => document.activeElement;

it("lists rules in a table that the keyboard reaches in reading order", async () => {
  const user = userEvent.setup();
  render(
    <RuleList
      orgSlug="acme"
      kind="workflow"
      rules={[rule("a"), rule("b")]}
      users={choices.users}
    />,
  );
  expectNames();
  const list = within(screen.getByRole("region", { name: "Workflow Rules" }));
  expect(list.getByRole("heading", { level: 2, name: "Workflow Rules" })).toBeTruthy();
  const table = within(list.getByRole("table"));
  expect(table.getAllByRole("row")).toHaveLength(3);
  expect(
    table
      .getAllByRole("columnheader")
      .slice(0, 3)
      .map((head) => head.textContent),
  ).toEqual(["Rule Name", "Filter by moduleAll", "Execute On"]);
  await user.tab();
  expect(focused()).toBe(list.getByRole("tab", { name: "Rules" }));
  await user.keyboard("{ArrowRight}");
  expect(focused()).toBe(list.getByRole("tab", { name: "Usage" }));
  expect(list.getByRole("tabpanel", { name: "Usage" })).toBeTruthy();
  await user.keyboard("{Home}");
  await user.tab();
  expect(focused()).toBe(list.getByRole("searchbox", { name: "Search" }));
  await user.tab();
  await user.tab();
  await user.tab();
  expect(focused()).toBe(list.getByRole("button", { name: "Create Rule" }));
  await user.tab();
  expect(focused()).toBe(list.getByRole("button", { name: "Filter by module All" }));
  await user.tab();
  await user.tab();
  expect(focused()).toBe(list.getByRole("link", { name: "Rule a" }));
  await user.tab();
  expect(focused()).toBe(list.getByRole("switch", { name: "Rule a is active" }));
});

it("names every control of the assignment list and of both editors", async () => {
  const user = userEvent.setup();
  const list = render(
    <RuleList
      orgSlug="acme"
      kind="assignment"
      rules={[
        {
          ...rule("a"),
          defaultOwnerId: null,
          entries: [{ criteria: null, recipients: [{ kind: "user", id: "ada" }] }],
        } as never,
      ]}
      users={choices.users}
    />,
  );
  expect(screen.getByRole("region", { name: "Assignment Rules" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Rule a" })).toBeTruthy();
  expectNames();
  await user.click(screen.getByRole("button", { name: "Create Assignment Rule" }));
  expect(screen.getByRole("dialog", { name: "Create Assignment Rule" })).toBeTruthy();
  expectNames();
  list.unmount();

  const workflow = render(
    <WorkflowEditor orgSlug="acme" choices={choices} rule={rule("a")} runs={[]} />,
  );
  expect(screen.getByRole("heading", { level: 2, name: /^Rule a/ })).toBeTruthy();
  expect(screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual([
    "Rule a",
    "When",
    "Condition 1",
    "Instant actions",
    "Execution log",
  ]);
  expectNames();
  workflow.unmount();

  render(
    <AssignmentEditor orgSlug="acme" choices={choices} start={{ name: "Web", description: "" }} />,
  );
  expect(screen.getByRole("region", { name: "New Assignment Rule" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "+ Add rule entry" }));
  expectNames();
});

it("puts a saved action into a rule by its name", async () => {
  const user = userEvent.setup();
  const id = "0192f0aa-1111-7222-8333-444455557777";
  render(
    <WorkflowEditor
      orgSlug="acme"
      choices={{ ...choices, savedActions: [{ id, name: "Mark city", kind: "field_update" }] }}
      start={{ name: "Hot", description: "" }}
    />,
  );
  await user.selectOptions(screen.getByLabelText("Instant actions: + Add action"), "Mark city");
  expect(screen.getByRole("link", { name: "Mark city" }).getAttribute("href")).toBe(
    "/crm/acme/settings/actions/field-updates",
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(actions.saveWorkflowRule.mock.calls[0]?.[1].branches[0].actions).toEqual([
    { kind: "saved", actionId: id },
  ]);
});
