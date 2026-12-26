import type { BlueprintRow } from "@crm/core/blueprints";
import { emptyDefinition } from "@crm/core/blueprints/model";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { render } from "@/test/render";
import { BlueprintEditor } from "./blueprint-editor";
import { addState, addTransition, processDefinition, processDraft } from "./draft";
import { processSvg } from "./export-image";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    saveBlueprintDraft: vi.fn(),
    publishBlueprint: vi.fn(),
    discardBlueprintDraft: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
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
      picklist: ["New", "Contacted", "Lost"].map((value) => ({
        storedValue: value,
        displayValue: value,
      })) as never,
    }),
  ],
  users: [{ id: "ada", name: "Ada" }],
  roles: [{ id: "sales", name: "Sales" }],
  groups: [],
  assignmentRules: [],
  emailTemplates: [],
  taskFields: [],
};
const blueprint = (values: Partial<BlueprintRow> = {}): BlueprintRow => ({
  id: "flow",
  name: "Follow up",
  description: "",
  module: "Leads",
  layoutId: "standard",
  field: "Lead_Status",
  enabled: false,
  position: 1,
  draft: emptyDefinition(),
  published: null,
  revision: 3,
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T09:00:00.000Z",
  records: 0,
  ...values,
});
const show = (values?: Partial<BlueprintRow>) =>
  render(<BlueprintEditor orgSlug="acme" blueprint={blueprint(values)} choices={choices} />);
const called = () => {
  let draft = addState(addState(processDraft(emptyDefinition()), "New"), "Contacted");
  draft = addTransition(draft, "New", "Contacted", "Call").draft;
  return processDefinition(draft);
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it("builds a process without a mouse on the canvas and publishes it", async () => {
  const user = userEvent.setup();
  actions.publishBlueprint.mockResolvedValue({
    ok: true,
    value: { blueprint: blueprint({ enabled: true, revision: 4 }), released: 0 },
  });
  show();
  await user.click(screen.getByRole("button", { name: "Add state New" }));
  await user.click(screen.getByRole("button", { name: "Add state Contacted" }));
  expect(screen.queryByRole("button", { name: "Add state New" })).toBeNull();

  const state = screen.getByRole("button", { name: "State: New" });
  const left = Number.parseInt((state.parentElement as HTMLElement).style.left, 10);
  fireEvent.keyDown(state, { key: "ArrowRight" });
  expect((state.parentElement as HTMLElement).style.left).toBe(`${left + 10}px`);
  await user.click(state);
  await user.selectOptions(screen.getByLabelText("New transition to"), "Contacted");
  await user.click(screen.getByRole("button", { name: "Add transition" }));

  const name = screen.getByLabelText("Transition Name");
  await user.clear(name);
  await user.type(name, "Call");
  await user.selectOptions(screen.getByLabelText(/Transition owners/), "role:sales");
  await user.click(screen.getByRole("tab", { name: "During" }));
  await user.selectOptions(screen.getByLabelText("+ Add item"), "note");
  await user.selectOptions(screen.getByLabelText("+ Add item"), "field");
  const asked = within(screen.getByRole("group", { name: "Item 2" }));
  // The state itself is not asked for: the transition sets it.
  expect(within(asked.getByLabelText("Field")).getAllByRole("option")).toHaveLength(2);
  await user.selectOptions(asked.getByLabelText("Field"), "City");
  await user.click(asked.getByLabelText("Required"));
  await user.click(screen.getByRole("button", { name: "Move item 2 up" }));
  await user.click(screen.getByRole("tab", { name: "After" }));
  await user.selectOptions(
    screen.getByLabelText("Actions after the transition: + Add action"),
    "add_tags",
  );
  await user.type(screen.getByLabelText("Tags, separated by commas"), "Called");
  await user.click(screen.getByRole("button", { name: "Publish" }));

  const [org, id, revision, input, existing] = actions.publishBlueprint.mock.calls[0] ?? [];
  expect([org, id, revision, existing]).toEqual(["acme", "flow", 3, "keep"]);
  expect(input.definition.transitions).toMatchObject([
    {
      name: "Call",
      from: ["New"],
      to: "Contacted",
      before: { owners: [{ kind: "record_owner" }, { kind: "role", id: "sales" }], criteria: null },
      during: [
        { kind: "field", field: "City", required: true, validation: null },
        { kind: "note", required: true },
      ],
      after: [{ kind: "add_tags", tags: ["Called"] }],
    },
  ]);
  expect(await screen.findByText("The blueprint is published and switched on.")).toBeTruthy();
});

it("names the place of every problem and keeps the work", async () => {
  const user = userEvent.setup();
  actions.publishBlueprint.mockResolvedValue({
    ok: false,
    message: "Check the entries.",
    fields: { "transitions.0.owners": ["required"], "transitions.0.during.1": ["field"] },
  });
  show({ draft: called() });
  await user.click(screen.getByRole("button", { name: "Publish" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Call, Transition owners: this is missing");
  expect(alert.textContent).toContain("Call, During 2: choose a field");
  expect(screen.getByRole("button", { name: "Transition: Call" })).toBeTruthy();
});

it("removes nodes by key, saves the draft and asks about records before it republishes", async () => {
  const user = userEvent.setup();
  const published = { ...called(), version: 1, publishedAt: "2026-12-01T09:00:00.000Z" };
  const live = { draft: null, published, enabled: true, records: 2 };
  actions.saveBlueprintDraft.mockResolvedValue({
    ok: true,
    value: blueprint({ ...live, draft: emptyDefinition(), revision: 4 }),
  });
  actions.publishBlueprint.mockResolvedValue({ ok: false, message: "no" });
  show(live);
  const save = screen.getByRole("button", { name: "Save as Draft" });
  expect(save.hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(screen.getByRole("button", { name: "State: Contacted" }), { key: "Delete" });
  expect(screen.queryByRole("button", { name: "Transition: Call" })).toBeNull();
  await user.click(save);
  expect(await screen.findByText(/The draft was saved/)).toBeTruthy();
  expect(screen.getByText("Showing the draft")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Republish" }));
  expect(actions.publishBlueprint).not.toHaveBeenCalled();
  const dialog = within(await screen.findByRole("alertdialog"));
  await user.click(dialog.getByLabelText(/They leave the process now/));
  await user.click(dialog.getByRole("button", { name: "Republish" }));
  // The second save uses the revision the first one returned.
  expect(actions.publishBlueprint.mock.calls[0]?.slice(2, 3)).toEqual([4]);
  expect(actions.publishBlueprint.mock.calls[0]?.[4]).toBe("release");
});

it("draws the exported picture with escaped names", () => {
  const draft = processDraft(called());
  const [transition] = draft.transitions;
  if (!transition) throw new Error("missing");
  const svg = processSvg(
    { ...draft, transitions: [{ ...transition, name: "A <b> & C" }] },
    new Map(),
  );
  const picture = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(picture.querySelector("parsererror")).toBeNull();
  expect([...picture.querySelectorAll("text")].map((text) => text.textContent)).toEqual([
    "New",
    "Contacted",
    "A <b> & C",
  ]);
});

it("lets a transition ask for a kiosk that fits its module", async () => {
  const user = userEvent.setup();
  render(
    <BlueprintEditor
      orgSlug="acme"
      blueprint={blueprint({ draft: called() })}
      choices={choices}
      kiosks={[
        { id: "k1", name: "Size", module: "Leads" },
        { id: "k2", name: "Other", module: "Deals" },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Call/ }));
  await user.click(screen.getByRole("tab", { name: "During" }));
  await user.selectOptions(screen.getByLabelText("+ Add item"), "kiosk");
  const choice = screen.getByRole("combobox", { name: "Kiosk" });
  expect(within(choice).queryByRole("option", { name: "Other" })).toBeNull();
  await user.selectOptions(choice, "Size");
  await user.click(screen.getByRole("button", { name: "Publish" }));
  const input = actions.publishBlueprint.mock.calls[0]?.[3];
  expect(input.definition.transitions[0].during).toMatchObject([
    { kind: "kiosk", kiosk: "k1", required: true },
  ]);
});

it("places only one blueprint widget in the During panel", async () => {
  const user = userEvent.setup();
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  render(
    <BlueprintEditor
      orgSlug="acme"
      blueprint={blueprint({ draft: called() })}
      choices={choices}
      widgets={[
        { id: first, name: "Preview" },
        { id: second, name: "Check" },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Call/ }));
  await user.click(screen.getByRole("tab", { name: "During" }));
  const add = screen.getByLabelText("+ Add item");
  await user.selectOptions(add, "widget");
  expect(within(add).queryByRole("option", { name: "Widget" })).toBeNull();
  await user.selectOptions(screen.getByRole("combobox", { name: "Widget" }), second);
  await user.click(screen.getByRole("button", { name: "Publish" }));
  expect(
    actions.publishBlueprint.mock.calls[0]?.[3].definition.transitions[0].during,
  ).toMatchObject([{ kind: "widget", widget: second }]);
});
