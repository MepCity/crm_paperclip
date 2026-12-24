// @vitest-environment jsdom
import type { WizardRow } from "@crm/core/wizards";
import { newButton, newScreen, newSection } from "@crm/core/wizards/model";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider, ModuleNamesProvider } from "@/i18n/client-provider";
import { MadeModulesProvider } from "@/lib/made-modules-context";
import { render } from "@/test/render";
import { WizardList } from "./wizard-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    copyWizard: vi.fn(),
    deleteWizard: vi.fn(),
    loadWizardRuns: vi.fn(),
    loadWizardSections: vi.fn(),
    setDefaultWizard: vi.fn(),
    setWizardEnabled: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

const screenOf = () => {
  const only = newScreen("One", { x: 0, y: 0 }, [newSection("Who", ["Last_Name"])]);
  only.buttons.push(newButton("Save", { save: true }));
  return { home: only.id, screens: [only] };
};
const row = (values: Partial<WizardRow> = {}): WizardRow => ({
  id: "w1",
  name: "Lead steps",
  module: "Leads",
  layoutId: "Leads:layout:default",
  profiles: ["admin"],
  definition: screenOf(),
  enabled: true,
  revision: 1,
  createdBy: "ada",
  createdAt: "2026-12-23T08:00:00Z",
  updatedBy: "ada",
  updatedAt: "2026-12-23T08:00:00Z",
  drafts: 0,
  gone: [],
  layoutGone: false,
  ...values,
});
const show = (wizards: WizardRow[], language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <WizardList
        orgSlug="acme"
        wizards={wizards}
        profiles={[
          { id: "admin", name: "Administrator" },
          { id: "standard", name: "Standard" },
        ]}
        defaults={{}}
        runs={[]}
        users={[{ id: "ada", name: "Ada" }]}
      />
    </LanguageProvider>,
  );
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  for (const mock of [...Object.values(router), ...Object.values(actions)]) mock.mockReset();
  for (const mock of Object.values(actions)) mock.mockResolvedValue({ ok: true, value: null });
  actions.loadWizardSections.mockResolvedValue({ ok: true, value: ["Lead Information", "Notes"] });
});
afterEach(cleanup);

it("explains wizards while there are none and starts one from chosen sections", async () => {
  show([]);
  expect(screen.getByText("Reduce complexity")).toBeDefined();
  press("Create Wizard");
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
  fireEvent.change(dialog.getByLabelText(/^Wizard Name/), { target: { value: "New steps" } });
  fireEvent.change(dialog.getByLabelText(/^Module/), { target: { value: "Leads" } });
  fireEvent.change(dialog.getByLabelText(/^Layout/), {
    target: { value: "Leads:layout:default" },
  });
  fireEvent.click(dialog.getByRole("radio", { name: /Made from the layout/ }));
  fireEvent.click(await dialog.findByRole("radio", { name: "Selected sections" }));
  fireEvent.click(dialog.getByRole("checkbox", { name: "Notes" }));
  fireEvent.click(dialog.getByRole("button", { name: "Next" }));
  expect(router.push).toHaveBeenCalledWith(
    "/crm/acme/settings/wizard/create?module=Leads&name=New+steps&type=layout&section=Notes",
  );
});

it("copies, switches off and deletes; drafts that would be lost are named first", async () => {
  show([row({ drafts: 2 })]);
  press("Copy Lead steps");
  await waitFor(() =>
    expect(actions.copyWizard).toHaveBeenCalledWith("acme", "w1", "Copy of Lead steps"),
  );
  fireEvent.click(screen.getByRole("switch", { name: "Lead steps active" }));
  const off = await screen.findByRole("alertdialog");
  expect(off.textContent).toContain("2 drafts are deleted");
  expect(actions.setWizardEnabled).not.toHaveBeenCalled();
  fireEvent.click(within(off).getByRole("button", { name: "Switch off" }));
  await waitFor(() => expect(actions.setWizardEnabled).toHaveBeenCalledWith("acme", "w1", false));
  press("Delete Lead steps");
  const gone = await screen.findByRole("alertdialog", { name: "Delete wizard?" });
  fireEvent.click(within(gone).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(actions.deleteWizard).toHaveBeenCalledWith("acme", "w1"));
});

it("offers a profile only the wizards it may use as default", async () => {
  show([row()]);
  fireEvent.click(screen.getByRole("tab", { name: "Default per profile" }));
  const standard = screen.getByRole("combobox", { name: "Default for Standard" });
  expect(within(standard).queryByRole("option", { name: "Lead steps" })).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "Default for Administrator" }), {
    target: { value: "w1" },
  });
  await waitFor(() =>
    expect(actions.setDefaultWizard).toHaveBeenCalledWith("acme", "Leads", "admin", "w1"),
  );
});

it("says in both languages that fields are gone", () => {
  show([row({ gone: ["Old_Field"] })]);
  expect(screen.getByText(/Fields that no longer exist: Old_Field/)).toBeDefined();
  cleanup();
  show([row({ gone: ["Old_Field"] })], "tr");
  expect(screen.getByText(/Old_Field/).textContent).not.toContain("no longer");
});

it("filters by a module of the organization, and offers it for a new wizard", async () => {
  const names = { singular: "Building", plural: "Buildings" };
  render(
    <ModuleNamesProvider names={{ CustomModule1: names }}>
      <MadeModulesProvider modules={[{ apiName: "CustomModule1", ...names, hidden: false }]}>
        <WizardList
          orgSlug="acme"
          wizards={[row(), row({ id: "w2", name: "Project steps", module: "CustomModule1" })]}
          profiles={[]}
          defaults={{}}
          runs={[]}
          users={[]}
        />
      </MadeModulesProvider>
    </ModuleNamesProvider>,
  );
  fireEvent.change(screen.getByLabelText("Module filter"), { target: { value: "CustomModule1" } });
  expect(screen.getByRole("link", { name: "Project steps" })).toBeDefined();
  expect(screen.queryByRole("link", { name: "Lead steps" })).toBeNull();
  press("Create Wizard");
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("option", { name: "Buildings" })).toBeDefined();
});
