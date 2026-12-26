// @vitest-environment jsdom
import type { FieldDefinition } from "@crm/core/records";
import type { WizardInput } from "@crm/core/wizards/model";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import type { WizardChoices } from "./types";
import { WizardBuilder } from "./wizard-builder";

const { router, saveWizard } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  saveWizard: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => ({ saveWizard }));

const field = (apiName: string, required = false) =>
  ({
    apiName,
    label: apiName.replaceAll("_", " "),
    dataType: "text",
    required,
    readOnly: false,
    views: { create: true, edit: true, quickCreate: true, view: true },
  }) as unknown as FieldDefinition;
const choices: WizardChoices = {
  module: "Leads",
  fields: [field("Last_Name", true), field("City"), field("Fax")],
  form: {
    layoutId: "Leads:layout:default",
    sections: [{ title: "Lead Information", fields: ["Last_Name", "City", "Fax"] }],
    companions: {},
    mandatory: ["Last_Name"],
  },
  users: [],
  roles: [],
  groups: [],
  profiles: [
    { id: "admin", name: "Administrator" },
    { id: "standard", name: "Standard" },
  ],
  emailTemplates: [],
};
const blank: WizardInput = {
  name: "Steps",
  module: "Leads",
  layoutId: "Leads:layout:default",
  profiles: [],
  definition: { home: "", screens: [] },
};
const open = (available = choices) => {
  window.localStorage.setItem("crm-wizard-tour", "1");
  render(<WizardBuilder orgSlug="acme" wizard={null} draft={blank} choices={available} />);
  return userEvent.setup();
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const stored = () => saveWizard.mock.calls.at(-1)?.[1] as WizardInput;

beforeEach(() => {
  for (const mock of [router.push, router.replace, router.refresh, saveWizard]) mock.mockReset();
  saveWizard.mockImplementation(async (_org, input) => ({
    ok: true,
    value: { ...input, id: "w1", revision: 1 },
  }));
});
afterEach(cleanup);

it("is built, joined and saved with the keyboard alone", async () => {
  const user = open();
  const addScreen = screen.getByRole("button", { name: "Add Screen" });
  addScreen.focus();
  await user.keyboard("{Enter}");
  // The next one is led to by the screen that is selected.
  addScreen.focus();
  await user.keyboard("{Enter}");
  const [first, second] = screen.getAllByRole("button", { name: /^Screen: / });
  first?.focus();
  await user.keyboard("{ArrowDown}");
  second?.focus();
  await user.keyboard("{Enter}");
  const city = screen.getByRole("button", { name: "Add City" });
  city.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "Remove City" })).toBeDefined();
  press(/Add button/);
  fireEvent.change(screen.getByLabelText("Button name"), { target: { value: "Store" } });
  fireEvent.click(screen.getByLabelText("Use this button to save the record"));
  press("Done");
  press("Save Wizard");
  await waitFor(() => expect(router.replace).toHaveBeenCalled());
  const { home, screens } = stored().definition;
  expect(home).toBe(screens[0]?.id);
  expect(screens[0]?.y).toBeGreaterThan(screens[1]?.y ?? 0);
  expect(screens[0]?.buttons[0]).toMatchObject({ name: "Next", link: screens[1]?.id });
  expect(screens[0]?.sections[0]?.items[0]).toMatchObject({ field: "Last_Name" });
  expect(screens[1]?.sections[0]?.items[0]).toMatchObject({ field: "City" });
  expect(screens[1]?.buttons[0]).toMatchObject({ name: "Store", save: true });
});

it("draws a screen where the canvas is double-clicked and a line where it is dragged", () => {
  open();
  const canvas = document.querySelector("[data-canvas]") as HTMLElement;
  fireEvent.doubleClick(canvas, { clientX: 200, clientY: 200 });
  fireEvent.doubleClick(canvas, { clientX: 700, clientY: 200 });
  expect(screen.getAllByRole("button", { name: /^Screen: / })).toHaveLength(2);
  const dot = document.querySelector("[data-connect]") as HTMLElement;
  fireEvent.pointerDown(dot, { button: 0, clientX: 200, clientY: 250 });
  fireEvent.pointerMove(dot, { clientX: 700, clientY: 200 });
  fireEvent.pointerUp(dot, { clientX: 700, clientY: 200 });
  expect(canvas.querySelectorAll("line")).toHaveLength(1);
});

it("names the place of every problem that the server finds", async () => {
  saveWizard.mockResolvedValueOnce({
    ok: false,
    message: "Check the wizard.",
    fields: { "screens.0": ["dead_end"], screens: ["mandatory_missing:Last_Name"] },
  });
  open();
  press("Add Screen");
  press("Save Wizard");
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Screen 1");
  expect(alert.textContent).toContain("add a button that saves or leads on");
  expect(alert.textContent).toContain("the mandatory field Last Name is on no screen");
  expect(router.replace).not.toHaveBeenCalled();
});

it("limits the wizard to profiles and discards the changes of a screen", async () => {
  open();
  press("Add Screen");
  press("Open screen");
  press("Add City");
  press("Discard changes");
  press("Permissions");
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByLabelText("All profiles"));
  const admin = within(dialog).getByLabelText("Administrator") as HTMLInputElement;
  const standard = within(dialog).getByLabelText("Standard") as HTMLInputElement;
  if (!standard.checked) fireEvent.click(standard);
  if (admin.checked) fireEvent.click(admin);
  fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
  press("Save Wizard");
  await waitFor(() => expect(saveWizard).toHaveBeenCalled());
  await waitFor(() => expect(router.replace).toHaveBeenCalled());
  expect(stored().profiles).toEqual(["standard"]);
  expect(JSON.stringify(stored().definition)).not.toContain("City");
});

it("configures a widget, a field-bound query and a custom button", async () => {
  const widgetId = crypto.randomUUID();
  const queryId = crypto.randomUUID();
  const functionId = crypto.randomUUID();
  const user = open({
    ...choices,
    widgets: [{ id: widgetId, name: "Overview" }],
    queries: [{ id: queryId, name: "Matching leads", params: ["name"] }],
    functions: [{ id: functionId, name: "Confirm", arguments: [] }],
  });
  press("Add Screen");
  press("Open screen");
  await user.click(screen.getByRole("tab", { name: "Components" }));
  press("Widget");
  await user.selectOptions(screen.getByLabelText("Widget"), widgetId);
  expect(screen.getByRole("button", { name: "Widget" })).toHaveProperty("disabled", true);
  press("Query");
  await user.selectOptions(screen.getByLabelText("Query"), queryId);
  await user.selectOptions(screen.getByLabelText("Parameter name"), "Last_Name");
  press(/Custom Button/);
  await user.selectOptions(screen.getByLabelText("Function to run *"), functionId);
  expect(screen.queryByLabelText("Link to a screen")).toBeNull();
  press(/Add button/);
  fireEvent.click(screen.getByLabelText("Use this button to save the record"));
  press("Add Custom Action");
  await user.selectOptions(screen.getByLabelText("Function to run *"), functionId);
  press("Done");
  press("Save Wizard");
  await waitFor(() => expect(saveWizard).toHaveBeenCalled());
  expect(stored().definition.screens[0]).toMatchObject({
    sections: [
      {
        items: [
          { kind: "field" },
          { kind: "widget", widgetId },
          { kind: "query", queryId, parameters: { name: { kind: "field", field: "Last_Name" } } },
        ],
      },
    ],
    buttons: [
      { functionCall: { functionId }, link: null, save: false },
      { save: true, customActions: [{ functionId }] },
    ],
  });
});
