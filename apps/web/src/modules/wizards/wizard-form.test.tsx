// @vitest-environment jsdom
import { createFixtureRecordService } from "@crm/core/records/fixture";
import {
  newButton,
  newRule,
  newScreen,
  newSection,
  type WizardDefinition,
  type WizardScreen,
} from "@crm/core/wizards/model";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RecordFormScreen } from "@/components/records/form/record-form-screen";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { leadsScreenDefinition } from "@/modules/leads/definition";
import type { WizardUse } from "@/server/wizards";
import { render } from "@/test/render";

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<object>()),
  apiFetch,
}));

beforeEach(() => apiFetch.mockResolvedValue({ data: { id: "900" } }));
afterEach(() => {
  cleanup();
  apiFetch.mockReset();
});

function definition(change: (screens: WizardScreen[]) => void = () => {}): WizardDefinition {
  const first = newScreen("Person", { x: 0, y: 0 }, [
    newSection("Who", ["Last_Name", "Company", "Designation", "Fax"]),
  ]);
  const second = newScreen("More", { x: 300, y: 0 }, [newSection("Rest", ["Description"])]);
  first.buttons.push(newButton("Go on", { link: second.id }));
  second.buttons.push(newButton("Store", { save: true }));
  const screens = [first, second];
  change(screens);
  return { home: first.id, screens };
}

let organization = 0;
async function open(wizard: WizardDefinition, more: Partial<WizardUse> = {}, recordId?: string) {
  const ctx = {
    orgId: `wizard-form-${++organization}`,
    orgSlug: "wizards",
    orgName: "Wizards",
    userId: "ada",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const record = recordId
    ? await fixture.create("Leads", { Last_Name: "Stored", Company: "Old" })
    : null;
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Ada", email: "a@example.test" }],
  });
  const visited: string[] = [];
  const use: WizardUse = {
    offered: [{ id: "w1", name: "Lead steps" }],
    profileId: "p1",
    wizard: { id: "w1", name: "Lead steps", definition: wizard },
    draft: null,
    trouble: null,
    gone: [],
    ...more,
  };
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        currentUserId={ctx.userId}
        recordId={record?.id}
        config={{
          module: "Leads",
          rules: leadsScreenDefinition.form.rules,
          sectionColumnOverrides: leadsScreenDefinition.form.fallbackColumns,
          paths: {
            detail: (id) => `detail:${id}`,
            create: "create",
            cancel: "list",
            wizard: (choice) => `wizard:${choice}`,
          },
          wizards: use,
          navigate: (path) => visited.push(path),
        }}
      />
    </ApiProvider>,
  );
  await screen.findByRole("combobox", { name: "Form" });
  return { visited, record };
}
const row = (name: string) => document.querySelector(`[data-form-field="${name}"]`);
const input = (name: string) => row(name)?.querySelector("input") as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(input(name), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const requests = () => apiFetch.mock.calls.filter(([, path]) => path.includes("/wizards/"));
const sent = (call = 0) => requests()[call] as [string, string, { body: never }];

test("asks screen by screen, keeps what was typed and stores one record", async () => {
  const { visited } = await open(definition());
  press("Go on");
  expect(await screen.findByText("Last Name cannot be empty.")).toBeDefined();
  expect(row("Description")).toBeNull();
  type("Last_Name", "Lovelace");
  type("Company", "Engines");
  press("Go on");
  expect(row("Description")).not.toBeNull();
  expect(row("Last_Name")).toBeNull();
  press("Back");
  expect(input("Last_Name").value).toBe("Lovelace");
  press("Go on");
  const store = screen.getByRole("button", { name: "Store" });
  fireEvent.click(store);
  fireEvent.click(store);
  await waitFor(() => expect(visited).toEqual(["detail:900"]));
  expect(requests()).toHaveLength(1);
  expect(sent()[1]).toBe("/crm/v2.2/wizards/w1/records");
  expect(sent()[2].body).toMatchObject({
    record: null,
    values: { Last_Name: "Lovelace", Company: "Engines" },
  });
});

test("an answer shows, requires and fills other fields", async () => {
  await open(
    definition(([first, second]) => {
      first?.rules.push({
        ...newRule(),
        criteria: {
          rows: [{ field: "Designation", comparator: "equal", value: "Buyer" }],
          pattern: "1",
        } as never,
        showFields: ["Fax"],
        requireFields: ["Fax"],
      });
      second?.rules.push({
        ...newRule(),
        criteria: {
          rows: [{ field: "Company", comparator: "equal", value: "Engines" }],
          pattern: "1",
        } as never,
        setValues: [{ field: "Description", value: "From the wizard" }],
        lockFields: ["Description"],
      });
    }),
  );
  type("Last_Name", "Lovelace");
  type("Company", "Engines");
  expect(row("Fax")).toBeNull();
  type("Designation", "Buyer");
  expect(row("Fax")).not.toBeNull();
  press("Go on");
  expect(await screen.findByText("Fax cannot be empty.")).toBeDefined();
  type("Fax", "0212");
  press("Go on");
  expect(row("Description")?.textContent).toContain("From the wizard");
  press("Store");
  await waitFor(() => expect(requests()).toHaveLength(1));
  expect(sent()[2].body).toMatchObject({
    values: { Fax: "0212", Description: "From the wizard" },
  });
});

test("shows a summary first and a message with values afterwards", async () => {
  const { visited } = await open(
    definition((screens) => {
      const button = screens[1]?.buttons[0];
      if (button)
        Object.assign(button, { summary: "always", message: "Welcome, $" + "{Last_Name}!" });
    }),
  );
  type("Last_Name", "Lovelace");
  type("Company", "Engines");
  press("Go on");
  press("Store");
  expect(screen.getByRole("heading", { name: "Check your answers" })).toBeDefined();
  expect(requests()).toHaveLength(0);
  expect(within(screen.getByRole("region", { name: "Who" })).getByText("Engines")).toBeDefined();
  press("Edit Who");
  type("Company", "Looms");
  press("Go on");
  press("Store");
  press("Store");
  expect(await screen.findByText("Welcome, Lovelace!")).toBeDefined();
  expect(visited).toEqual([]);
  press("OK");
  await waitFor(() => expect(visited).toEqual(["detail:900"]));
  expect(sent()[2].body).toMatchObject({ values: { Company: "Looms" } });
});

test("opens a draft where it was left and keeps it under the same id", async () => {
  const wizard = definition();
  await open(wizard, {
    draft: {
      id: "d1",
      screenId: wizard.screens[1]?.id ?? "",
      values: { Last_Name: "Lovelace", Company: "Engines" },
    },
  });
  expect(row("Description")).not.toBeNull();
  press("Save as draft");
  expect(await screen.findByText(/^The draft is saved/)).toBeDefined();
  expect(sent()[1]).toBe("/crm/v2.2/wizards/drafts");
  expect(sent()[2]).toMatchObject({
    method: "PUT",
    body: { id: "d1", screen: wizard.screens[1]?.id, values: { Last_Name: "Lovelace" } },
  });
  press("Store");
  await waitFor(() => expect(requests()).toHaveLength(2));
  expect(sent(1)[2].body).toMatchObject({ token: "d1" });
});

test("editing sends only what changed", async () => {
  const { record } = await open(definition(), {}, "stored");
  expect(input("Last_Name").value).toBe("Stored");
  type("Company", "New");
  press("Go on");
  press("Store");
  await waitFor(() => expect(requests()).toHaveLength(1));
  expect(sent()[2].body).toMatchObject({ record: record?.id, values: { Company: "New" } });
  expect((sent()[2].body as { values: object }).values).not.toHaveProperty("Last_Name");
});

test("a refused save opens the screen of the field it is about", async () => {
  const { ValidationError } = await import("@crm/core/errors");
  apiFetch.mockRejectedValueOnce(new ValidationError({ Company: ["This company is blocked."] }));
  const { visited } = await open(definition());
  type("Last_Name", "Lovelace");
  type("Company", "Engines");
  press("Go on");
  press("Store");
  expect(await screen.findByText("This company is blocked.")).toBeDefined();
  expect(input("Company").value).toBe("Engines");
  expect(visited).toEqual([]);
});

test("says what is wrong with a wizard that lost a field, a draft or itself", async () => {
  await open(definition(), { gone: ["Old_Field"] });
  expect(screen.getByRole("alert").textContent).toContain("Old Field");
  cleanup();
  await open(definition(), { wizard: null, trouble: "gone" });
  expect(screen.getByRole("alert").textContent).toBeTruthy();
  // The ordinary form stands in.
  expect(screen.getByRole("button", { name: "Save and New" })).toBeDefined();
});

test("asks before another form throws entries away", async () => {
  const { visited } = await open(definition());
  fireEvent.change(screen.getByRole("combobox", { name: "Form" }), {
    target: { value: "standard" },
  });
  await waitFor(() => expect(visited).toEqual(["wizard:standard"]));
  type("Company", "Engines");
  fireEvent.change(screen.getByRole("combobox", { name: "Form" }), {
    target: { value: "standard" },
  });
  expect(visited).toHaveLength(1);
  expect(await screen.findByRole("alertdialog")).toBeDefined();
});
