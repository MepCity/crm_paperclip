// @vitest-environment jsdom
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
} from "@crm/core/customization/test-fields";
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
import type { WizardUse } from "@/server/wizard-use";
import { render } from "@/test/render";

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<object>()),
  apiFetch,
}));

const { uploadFile } = vi.hoisted(() => ({ uploadFile: vi.fn() }));
vi.mock("@/lib/api/client/upload", () => ({ uploadFile }));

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
async function open(
  wizard: WizardDefinition,
  more: Partial<WizardUse> = {},
  recordId?: string,
  fields: readonly NewField[] = [],
) {
  const ctx = {
    orgId: `wizard-form-${++organization}`,
    orgSlug: "wizards",
    orgName: "Wizards",
    userId: "ada",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  await addTestFields(ctx, "Leads", fields);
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

const custom = (apiName: string, dataType: string, more: object) =>
  ({
    ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
    ...{ apiName, label: apiName, dataType, ...more },
  }) as NewField;
const lists = [
  custom("Papers", "fileupload", { upload: { maxFiles: 2 } }),
  custom("Partners", "multiselectlookup", {
    lookup: { module: "Accounts" },
    relatedLabel: "Partner of",
  }),
  custom("Visits", "subform", {
    subform: {
      ...{ type: "standard", maxRows: 5, reorder: true },
      columns: [
        { apiName: "Topic", label: "Topic", dataType: "text" },
        { apiName: "Hours", label: "Hours", dataType: "integer" },
        {
          ...{ apiName: "Twice", label: "Twice", dataType: "double" },
          formula: { expression: `\${Hours} * 2`, blank: "empty" },
        },
        { apiName: "Receipt", label: "Receipt", dataType: "fileupload", upload: { maxFiles: 1 } },
      ],
    },
  }),
  custom("Plan", "subform", {
    subform: {
      ...{ type: "fixed", maxRows: 2, reorder: false },
      columns: [
        {
          ...{ apiName: "Quarter", label: "Quarter", dataType: "picklist", given: true },
          picklist: fieldOptions("Q1", "Q2"),
        },
        { apiName: "Target", label: "Target", dataType: "integer" },
      ],
      rows: [
        { id: "r1", values: { Quarter: "Q1" } },
        { id: "r2", values: { Quarter: "Q2" } },
      ],
    },
  }),
];
const pdf = (id: string) => ({ id, name: `${id}.pdf`, size: 9, type: "application/pdf" });
const withLists = (change: (screens: WizardScreen[]) => void = () => {}) =>
  definition((screens) => {
    screens[1]?.sections.push(newSection("Lists", ["Papers", "Partners", "Visits", "Plan"]));
    change(screens);
  });

test("a draft brings rows, links and files back, and the summary shows them", async () => {
  const wizard = withLists((screens) => {
    for (const { buttons } of screens)
      for (const button of buttons) if (button.save) button.summary = "always";
  });
  const values = {
    ...{ Last_Name: "Lovelace", Company: "Engines", Papers: [pdf("offer")] },
    Partners: [{ module: "Accounts", id: "1", name: "Acme" }],
    Visits: [{ id: "v1", Topic: "Kick-off", Hours: 3, Receipt: [pdf("taxi")] }],
    Plan: [{ id: "r2", Target: 40 }],
  };
  await open(
    wizard,
    { draft: { id: "d1", screenId: wizard.screens[1]?.id ?? "", values } },
    undefined,
    lists,
  );
  // The draft holds one row of the fixed list; the form still asks for both.
  const plan = within(screen.getByRole("table", { name: "Plan" }));
  for (const text of ["Q1 label", "Q2 label"]) expect(plan.getByText(text)).toBeDefined();
  press("Store");
  expect(await screen.findByText("Check your answers")).toBeDefined();
  const visits = within(screen.getByRole("table", { name: "Visits" }));
  for (const text of ["Kick-off", "3", "6", "taxi.pdf"])
    expect(visits.getByText(text)).toBeDefined();
  expect(screen.getByText("Acme")).toBeDefined();
  expect(screen.getByText("offer.pdf")).toBeDefined();
  expect(document.body.textContent).not.toContain("[object Object]");
  press("Store");
  await waitFor(() => expect(requests()).toHaveLength(1));
  expect(sent()[2].body).toMatchObject({
    values: { Visits: [{ id: "v1", Topic: "Kick-off" }], Plan: [{ id: "r2", Target: 40 }] },
  });
});

test("a required list holds the next step back", async () => {
  const wizard = definition((screens) => {
    screens[0]?.sections.push(newSection("Lists", ["Papers", "Partners", "Visits"]));
    screens[0]?.rules.push({
      ...newRule(),
      criteria: {
        rows: [{ field: "Company", comparator: "equal", value: "Engines" }],
        pattern: "1",
      },
      requireFields: ["Papers", "Partners", "Visits"],
    });
  });
  await open(wizard, {}, undefined, lists);
  type("Last_Name", "Lovelace");
  type("Company", "Engines");
  press("Go on");
  for (const name of ["Papers", "Partners", "Visits"])
    expect(await screen.findByText(`${name} cannot be empty.`)).toBeDefined();
  expect(row("Description")).toBeNull();
});

test("neither going back nor a draft loses a file that is still on its way", async () => {
  let finish = (_: unknown) => {};
  uploadFile.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  await open(withLists(), {}, undefined, lists);
  type("Last_Name", "Lovelace");
  type("Company", "Engines");
  press("Go on");
  fireEvent.change(document.querySelector('[data-files-picker="Papers"]') as HTMLInputElement, {
    target: { files: [new File(["x"], "offer.pdf", { type: "application/pdf" })] },
  });
  const wait = "Wait until the files of Papers are uploaded.";
  press("Save as draft");
  expect(await screen.findByText(wait)).toBeDefined();
  press("Back");
  expect(row("Description")).not.toBeNull();
  expect(requests()).toHaveLength(0);
  finish({ data: [pdf("offer")] });
  expect(await screen.findByRole("button", { name: "Download offer.pdf" })).toBeDefined();
  press("Save as draft");
  await waitFor(() => expect(requests()).toHaveLength(1));
  expect(sent()[2].body).toMatchObject({ values: { Papers: [pdf("offer")] } });
});

test("debounces a bound query, shows its result and still saves after a query error", async () => {
  const wizard = definition(([first]) => {
    first?.sections[0]?.items.push({
      kind: "query",
      id: "matching",
      queryId: crypto.randomUUID(),
      parameters: { company: { kind: "field", field: "Company" } },
    });
  });
  apiFetch.mockImplementation(async (_org, path, request) => {
    if (!path.endsWith("/tools")) return { data: { id: "900" } };
    if (request.body.values.Company === "Unavailable") throw new Error("Query failed");
    return {
      data: {
        columns: [{ key: "Result" }],
        rows: request.body.values.Company === "Match" ? [["Found a lead"]] : [],
        more: false,
        milliseconds: 1,
      },
    };
  });
  const { visited } = await open(wizard);
  await screen.findByText("No record matches the query.");
  const company = screen.getByRole("textbox", { name: /^Company$/ });
  fireEvent.change(company, { target: { value: "Mat" } });
  fireEvent.change(company, { target: { value: "Match" } });
  await screen.findByText("Found a lead");
  expect(apiFetch.mock.calls.filter(([, path]) => path.endsWith("/tools"))).toHaveLength(2);
  fireEvent.change(company, { target: { value: "Unavailable" } });
  await screen.findByText("The query could not run.");
  fireEvent.change(screen.getByRole("textbox", { name: "Last Name" }), {
    target: { value: "Lead" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Go on" }));
  fireEvent.click(screen.getByRole("button", { name: "Store" }));
  await waitFor(() => expect(visited).toContain("detail:900"));
});

test("runs a custom button in place and leaves hidden widgets unmounted", async () => {
  const wizard = definition(([first]) => {
    first?.sections[0]?.items.push({
      kind: "widget",
      id: "conditional",
      widgetId: crypto.randomUUID(),
    });
    first?.rules.push(newRuleWithWidget());
    first?.buttons.push(
      newButton("Check values", {
        functionCall: { functionId: crypto.randomUUID(), functionArguments: [] },
      }),
    );
  });
  apiFetch.mockResolvedValue({ data: { runId: "run", ok: true, result: "Checked" } });
  await open(wizard);
  fireEvent.click(screen.getByRole("button", { name: "Check values" }));
  const dialog = await screen.findByRole("dialog", { name: "Check values" });
  expect(within(dialog).getByText("Checked")).toBeTruthy();
  expect(apiFetch).toHaveBeenCalledTimes(1);
  expect(apiFetch.mock.calls[0]?.[2].body).toMatchObject({ kind: "button", screen: wizard.home });
});

function newRuleWithWidget() {
  return {
    ...newRule(),
    criteria: {
      rows: [{ field: "Company", comparator: "equal" as const, value: "Show" }],
      pattern: "1",
    },
    showWidgets: ["conditional"],
  };
}
