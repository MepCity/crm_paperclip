import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, putFieldPermissions, updateProfile } from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { MCP_SCOPES } from "@crm/core/mcp";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { getRecordService } from "@/lib/records";
import { toolsOf } from "./servers";
import { askServer, connectClient } from "./test-client";

const SERVER = "crm-module-customization";
const BOTH = [MCP_SCOPES.read, MCP_SCOPES.execute];
const RIGHT = 'the right "Module Customization"';

let ctx: OrgContext;
let admin: string;
let reader: string;
/** May use the server, but not customize modules; Email of a lead is hidden from them. */
let ordinary: string;
/** May customize modules, but does not see the two addresses of a lead. */
let half: string;

// biome-ignore lint/suspicious/noExplicitAny: every tool answers with another shape
type Answer = any;
const ask = (token: string, method: string, params: object = {}) =>
  askServer({ orgSlug: ctx.orgSlug, server: SERVER, token }, method, params);

/** What a tool answers, or `{ refused }` with the words of its refusal. */
async function call(name: string, input: object = {}, token = admin): Promise<Answer> {
  const { status, message } = await ask(token, "tools/call", { name, arguments: input });
  expect(status).toBe(200);
  if (message.error) throw new Error(message.error.message);
  const { text } = message.result.content[0];
  return message.result.isError ? { refused: text } : JSON.parse(text);
}
const sectionsOf = async (module = "Leads") => (await call("getLayoutById", { module })).sections;
const placeOf = async (field: string) =>
  (await sectionsOf()).find(({ columns }: Answer) => columns.flat().includes(field))?.label;
const audit = () => listAudit(ctx, { limit: 100 });

/** The example a description gives, as a model would copy it. */
const exampleOf = (description: string): object | undefined => {
  const text = /\{"(?:module|name|id)".*\}/.exec(description)?.[0];
  return text && JSON.parse(text);
};

beforeAll(async () => {
  ({ ctx } = await createTestOrganization());
  const standard = (await listProfiles(ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(ctx, { sourceProfileId: standard?.id as string, name: "O" });
  const { permissions } = profile;
  await updateProfile(ctx, {
    profileId: profile.id,
    permissions: {
      ...permissions,
      admin: { ...permissions.admin, moduleCustomization: false },
      features: { ...permissions.features, mcp: { getData: true, executeActions: true } },
    },
  });
  await putFieldPermissions(ctx, {
    ...{ profileId: profile.id, module: "Leads" },
    fields: [{ field: "Email", access: "hidden" }],
  });
  const added = await addAccessTestMember(ctx, { profile: profile.id });
  ordinary = await connectClient(added.ctx, SERVER, BOTH);
  const second = await cloneProfile(ctx, { sourceProfileId: profile.id, name: "H" });
  await updateProfile(ctx, {
    profileId: second.id,
    permissions: {
      ...second.permissions,
      admin: { ...second.permissions.admin, moduleCustomization: true },
    },
  });
  await putFieldPermissions(ctx, {
    ...{ profileId: second.id, module: "Leads" },
    fields: ["Email", "Secondary_Email"].map((field) => ({ field, access: "hidden" as const })),
  });
  half = await connectClient(
    (await addAccessTestMember(ctx, { profile: second.id })).ctx,
    ...([SERVER, BOTH] as const),
  );
  admin = await connectClient(ctx, SERVER, BOTH);
  reader = await connectClient(ctx, SERVER, [MCP_SCOPES.read]);
}, 180_000);

describe("the customization server", () => {
  it("says of every tool whether it changes something, and deletes no field", async () => {
    const { message } = await ask(admin, "tools/list");
    const tools: Answer[] = message.result.tools;
    expect(tools.map(({ name }) => name)).toEqual(toolsOf(SERVER).map(({ name }) => name));
    for (const { name, annotations, inputSchema } of tools) {
      const changes = /^(create|update|delete)/.test(name);
      expect(annotations.readOnlyHint, name).toBe(!changes);
      expect(typeof annotations.destructiveHint, name).toBe(changes ? "boolean" : "undefined");
      expect(typeof annotations.idempotentHint, name).toBe(changes ? "boolean" : "undefined");
      expect(inputSchema.additionalProperties, name).toBe(false);
      expect(name).not.toMatch(/delete(?:Fields?|Modules?)/i);
    }
  });

  it("gives examples that its own tools take", () => {
    const examples = toolsOf(SERVER).flatMap(({ input, description }) => {
      const example = exampleOf(description);
      return example ? [input.safeParse(example).error] : [];
    });
    expect(examples).toEqual(Array(5).fill(undefined));
  });

  it("changes nothing for a client that was only allowed to read", async () => {
    const input = { module: "Leads", label: "Never", type: "text" };
    const refused = await ask(reader, "tools/call", { name: "createFields", arguments: input });
    expect(refused.status).toBe(403);
    expect(refused.headers.get("WWW-Authenticate")).toContain('scope="mcp:execute"');
    expect(await call("getFieldsWithID", { module: "Leads", field: "Never" })).toHaveProperty(
      "refused",
    );
  });

  it("refuses whoever may not customize, and shows them what they may see", async () => {
    const as = (name: string, input: object) => call(name, input, ordinary);
    const changes: [string, object][] = [
      ["createFields", { module: "Leads", label: "Nope", type: "text" }],
      ["updateField", { module: "Leads", field: "Company", label: "Nope" }],
      ["updateLayout", { module: "Leads", changes: [{ do: "add_section", label: "Nope" }] }],
      ["createGlobalPicklist", { name: "Nope", values: [{ label: "a" }] }],
      ["createGlobalPicklist", { name: "Nope", from_field: { module: "Leads", field: "Rating" } }],
      ["updateGlobalPicklistById", { id: "x", name: "Nope" }],
      ["getBulkGlobalPicklists", {}],
      ["getSingleGlobalPicklists", { id: "x" }],
    ];
    for (const [name, input] of changes)
      expect((await as(name, input)).refused, name).toContain(RIGHT);
    expect(JSON.stringify(await sectionsOf())).toContain('"Email"');
    const layout = JSON.stringify(await as("getLayoutById", { module: "Leads" }));
    expect(layout).toContain('"Company"');
    expect(layout).not.toContain('"Email"');
    const hidden = await as("getFieldsWithID", { module: "Leads", field: "Email" });
    expect(hidden.refused).toContain('no field "Email"');
  });

  it("adds a field of every kind to the form, with the values records then take", async () => {
    const add = (input: object) => call("createFields", { module: "Leads", ...input });
    const budget = await add({
      ...{ label: "Budget range", type: "picklist", default_value: "low" },
      options: [{ label: "Low" }, { label: "High", color: "green" }],
    });
    expect(budget).toMatchObject({
      ...{ added: true, field: "Budget_Range", type: "picklist", custom: true },
      ...{ default_value: "Low", section: { label: expect.any(String) } },
      options: [
        { value: "Low", label: "Low" },
        { value: "High", label: "High", color: "green" },
      ],
    });
    const kinds: object[] = [
      { type: "text", max_length: 20, unique: true },
      { type: "textarea" },
      { type: "integer", default_value: 3 },
      { type: "double", decimal_places: 3 },
      { type: "percent" },
      { type: "currency" },
      { type: "boolean", default_value: true },
      { type: "date", default_value: "creation" },
      { type: "radio", options: [{ label: "Yes" }, { label: "No" }] },
      { type: "multiselectpicklist", options: [{ label: "A" }, { label: "B" }] },
      { type: "lookup", lookup_module: "Accounts" },
      { type: "autonumber", auto_number: { prefix: "L-", start: 5 } },
      { type: "formula", formula: { expression: `\${Annual_Revenue} * 2`, returns: "currency" } },
    ];
    for (const [index, input] of kinds.entries()) {
      const answer = await add({ label: `Kind ${index}`, ...input });
      expect(answer, JSON.stringify(input)).toMatchObject({ added: true, ...without(input) });
    }
    const { id } = await getRecordService(ctx).create("Leads", {
      ...{ Last_Name: "Ada", Company: "X", Annual_Revenue: 10 },
    });
    const { fields } = await getRecordService(ctx).get("Leads", id);
    expect(fields).toMatchObject({ Budget_Range: "Low", Kind_2: 3, Kind_12: 20 });
  }, 120_000);

  it("says what is wrong with a field instead of making another one", async () => {
    const add = async (input: object) =>
      (await call("createFields", { module: "Leads", label: "Wrong", ...input })).refused;
    expect(await add({ type: "picklist" })).toContain("global_picklist");
    expect(await add({ type: "lookup" })).toContain("lookup_module");
    expect(await add({ type: "date", max_length: 5 })).toContain("max_length");
    expect(await add({ type: "text", label: "company" })).toContain("already has a field");
    expect(await add({ type: "text", section: "Nowhere" })).toContain('called "Nowhere"');
    expect(
      await add({ type: "picklist", options: [{ label: "a" }], default_value: "b" }),
    ).toContain('"b" is not an option');
    expect(await add({ type: "subform" })).toBeTruthy();
    expect((await call("getFields", { module: "Leads", fields: ["Wrong"] })).fields).toEqual([]);
  });

  it("changes the options of a pick list by name and keeps the rest", async () => {
    const field = { module: "Leads", field: "Budget_Range" };
    const answer = await call("updateField", {
      ...{ ...field, label: "Budget", tooltip: "Per year" },
      options: {
        add: [{ label: "Middle", before: "High" }],
        change: [{ value: "High", label: "Very high" }],
      },
    });
    expect(answer).toMatchObject({ changed: true, label: "Budget", tooltip: "Per year" });
    expect(answer.options.map(({ value, label }: Answer) => [value, label])).toEqual([
      ["Low", "Low"],
      ["Middle", "Middle"],
      ["High", "Very high"],
    ]);
    expect(answer.default_value).toBe("Low");
    // A value that a record holds does not vanish.
    const used = await call("updateField", { ...field, options: { remove: ["Low"] } });
    expect(used).toHaveProperty("refused");
    expect((await call("updateField", { ...field, label: "Budget" })).changed).toBe(false);
    const unknown = await call("updateField", { ...field, options: { remove: ["Nope"] } });
    expect(unknown.refused).toContain("getFieldsWithID");
  });

  it("rearranges the layout as asked, or not at all", async () => {
    const answer = await call("updateLayout", {
      module: "Leads",
      changes: [
        { do: "add_section", label: "Money" },
        { do: "move_field", field: "Budget_Range", section: "Money", column: 2 },
        { do: "move_field", field: "Kind_5", before: "Budget_Range" },
        { do: "hide_field", field: "Kind_1" },
      ],
    });
    const money = answer.sections.find(({ label }: Answer) => label === "Money");
    expect(money.columns).toEqual([[], ["Kind_5", "Budget_Range"]]);
    expect(answer.unused_fields).toContain("Kind_1");
    const failed = await call("updateLayout", {
      module: "Leads",
      changes: [
        { do: "rename_section", section: "Money", label: "Gold" },
        { do: "move_field", field: "Nope", section: "Gold" },
      ],
    });
    expect(failed.refused).toContain('"Nope"');
    expect(await placeOf("Budget_Range")).toBe("Money");
    const moved = await call("updateLayout", {
      module: "Leads",
      changes: [
        { do: "move_section", section: "Money", before: (await sectionsOf())[0].id },
        { do: "set_columns", section: "Money", columns: 1 },
      ],
    });
    expect(moved.sections[0]).toMatchObject({
      label: "Money",
      columns: [["Kind_5", "Budget_Range"]],
    });
  });

  it("asks nobody for a value that the system gives", async () => {
    for (const field of ["id", "Created_Time", "Full_Name", "Modified_By"]) {
      const { refused } = await call("updateField", { module: "Leads", field, required: true });
      expect(refused, field).toContain("cannot be changed");
    }
    const { id } = await getRecordService(ctx).create("Leads", { Last_Name: "New", Company: "X" });
    expect(id).toBeTruthy();
  });

  it("saves one of two changes at the same moment and says so of the other", async () => {
    const answers: Answer[] = await Promise.all(
      ["One", "Two"].map((label) =>
        call("updateLayout", { module: "Accounts", changes: [{ do: "add_section", label }] }),
      ),
    );
    const refused = answers.filter((answer) => answer.refused);
    for (const answer of refused)
      expect(answer.refused).toContain("nothing of this call was saved");
    const labels = (await sectionsOf("Accounts")).map(({ label }: Answer) => label);
    expect(labels.filter((label: string) => ["One", "Two"].includes(label))).toHaveLength(
      2 - refused.length,
    );
  });

  it("keeps what a person may not see out of the names and the reach of a layout", async () => {
    await call("updateLayout", {
      module: "Leads",
      changes: [
        { do: "add_section", label: "Secret place" },
        { do: "move_field", field: "Email", section: "Secret place" },
        { do: "add_section", label: "Mixed" },
        { do: "move_field", field: "Phone", section: "Mixed" },
        { do: "move_field", field: "Secondary_Email", section: "Mixed" },
      ],
    });
    const change = (section: string) =>
      call("updateLayout", { module: "Leads", changes: [{ do: "remove_section", section }] }, half);
    const { refused } = await change("Secret place");
    expect(refused).toContain('No section is called "Secret place"');
    expect(refused.replace('called "Secret place"', "")).not.toContain("Secret place");
    expect((await change("Mixed")).refused).toContain("fields that this person may not see");
    expect(await placeOf("Email")).toBe("Secret place");
  });

  it("turns a pick list of a module into a global one that another field joins", async () => {
    const made = await call("createGlobalPicklist", {
      ...{ name: "Budgets", from_field: { module: "Leads", field: "Budget_Range" } },
    });
    expect(made).toMatchObject({ added: true, name: "Budgets", used_by: ["Leads: Budget"] });
    const { id } = made;
    expect(await call("getFieldsWithID", { module: "Leads", field: "Budget_Range" })).toMatchObject(
      { global_picklist: id },
    );
    await call("createFields", {
      ...{ module: "Contacts", label: "Budget", type: "picklist", global_picklist: id },
    });
    const changed = await call("updateGlobalPicklistById", {
      ...{ id, add_values: [{ label: "None" }] },
      ...{ change_values: [{ value: "Middle", label: "Medium" }] },
    });
    expect(changed.used_by).toEqual(expect.arrayContaining(["Leads: Budget", "Contacts: Budget"]));
    const { options } = await call("getFieldsWithID", { module: "Contacts", field: "Budget" });
    expect(options.map(({ label }: Answer) => label)).toEqual([
      ...["Low", "Medium", "Very high", "None"],
    ]);
    // Records hold "Low": it goes only when another value takes its place.
    const open = await call("updateGlobalPicklistById", { id, remove_values: [{ value: "Low" }] });
    expect(open.refused).toContain("replace_with");
    const inside = await call("updateField", {
      ...{ module: "Contacts", field: "Budget", options: { add: [{ label: "x" }] } },
    });
    expect(inside.refused).toContain("updateGlobalPicklistById");
    expect((await call("getBulkGlobalPicklists")).global_picklists).toEqual(
      expect.arrayContaining([expect.objectContaining({ id })]),
    );
  });

  it("leaves the audit entries of the settings pages", async () => {
    const text = JSON.stringify(await audit());
    expect(text).toContain("modules_fields");
    expect(text).toContain("global_sets");
    expect(text).toContain("Budget range");
  });
});

/** What an answer repeats of an input. */
function without(input: object): object {
  const {
    options: _,
    default_value,
    auto_number,
    formula,
    lookup_module,
    ...rest
  } = input as Record<string, Answer>;
  return {
    ...rest,
    ...(formula ? { formula: { returns: formula.returns } } : {}),
    ...(auto_number ? { auto_number: { prefix: auto_number.prefix } } : {}),
    ...(lookup_module ? { leads_to: [lookup_module] } : {}),
    ...(default_value !== undefined && default_value !== "creation" ? { default_value } : {}),
  };
}
