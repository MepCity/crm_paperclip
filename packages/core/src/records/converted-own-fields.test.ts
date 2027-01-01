import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { CustomizationCommand } from "../customization/commands";
import { CustomizationService } from "../customization/service";
import {
  addTestFields,
  everyField,
  fieldBase,
  fieldOptions,
  mapTestFields,
  type NewField,
  retireTestField,
} from "../customization/test-fields";
import type { MaskStyle } from "../masking/model";
import type { OrgContext } from "../tenancy/types";
import type { Criteria, RecordInput } from "./contract";
import { conversionCopies, createFixtureRecordService } from "./fixture";
import { fixtureCustomizationPort } from "./fixture/metadata-projection";
import { renameCriteria } from "./validation-rules";

const context = (): OrgContext => ({
  orgId: randomUUID(),
  orgSlug: "converted",
  orgName: "Converted",
  userId: "test-user",
  role: "admin",
});
const text = (apiName: string, more: object = {}): NewField =>
  ({ ...fieldBase, apiName, label: apiName, dataType: "text", maxLength: 50, ...more }) as NewField;
const list = (apiName: string, ...options: string[]): NewField =>
  ({
    ...fieldBase,
    apiName,
    label: apiName,
    dataType: "picklist",
    picklist: fieldOptions(...options),
  }) as NewField;

async function document(ctx: OrgContext, module: "Quotes" | "Sales_Orders", more: RecordInput) {
  const service = createFixtureRecordService(ctx);
  const product = await service.create("Products", { Product_Name: randomUUID(), Unit_Price: 5 });
  const lines = [
    { Product_Name: { module: "Products", id: product.id }, Quantity: 1, List_Price: 5 },
  ];
  const { id } = await service.create(module, {
    Subject: "Agreed",
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    [module === "Quotes" ? "Quoted_Items" : "Ordered_Items"]: lines,
    ...more,
  } as RecordInput);
  return { id, product: product.id };
}

it.each([
  ["Quotes", "Sales_Orders"],
  ["Quotes", "Invoices"],
  ["Sales_Orders", "Invoices"],
] as const)("carries the own fields both have from %s to %s", async (source, target) => {
  const ctx = context();
  await addTestFields(ctx, source, [...everyField, text("Only_Here")]);
  await addTestFields(ctx, target);
  const service = createFixtureRecordService(ctx);
  const values = {
    Memo: "two\nlines",
    Mail: "a@b.example",
    Count: 8,
    Cost: 12.5,
    Checked: false,
    Day: "2031-05-17",
    Choice: "b",
    Choices: ["x", "z"],
    Engineer: ctx.userId,
  };
  const { id, product } = await document(ctx, source, {
    ...values,
    Note: "one of it",
    Only_Here: "stays",
  });
  await service.update(source, id, { Product: { module: "Products", id: product } });

  const made = await service.get(target, await service.convertDocument(source, id, target));
  expect(made.fields).toMatchObject({
    ...values,
    Product: { module: "Products", id: product },
    // Worked out and numbered anew; a unique value stays with its record.
    Total: 100,
    Number: "K-7/26",
    Note: null,
  });
  expect(made.fields).not.toHaveProperty("Only_Here");
});

it("leaves out what the new document does not accept instead of failing", async () => {
  const ctx = context();
  const several = (...options: string[]) => ({
    ...list("Several", ...options),
    dataType: "multiselectpicklist" as const,
    acceptsJsonArray: true,
  });
  await addTestFields(ctx, "Quotes", [
    list("Way", "road", "sea"),
    several("a", "b"),
    text("Long"),
    text("Kind"),
    text("Gone"),
    list("Head", "h1", "h2"),
    list("Child", "c1", "c2"),
  ]);
  await addTestFields(ctx, "Sales_Orders", [
    list("Way", "road"),
    several("a"),
    text("Long", { maxLength: 3 }),
    { ...fieldBase, apiName: "Kind", label: "Kind", dataType: "integer" } as NewField,
    text("Gone"),
    list("Head", "h1", "h2"),
    list("Child", "c1", "c2"),
  ]);
  await mapTestFields(ctx, "Sales_Orders", ["Head", "Child"], { h1: ["c1"], h2: ["c2"] });
  const service = createFixtureRecordService(ctx);
  const { id } = await document(ctx, "Quotes", {
    Way: "sea",
    Several: ["a", "b"],
    Long: "too long",
    Kind: "5",
    Gone: "x",
    Head: "h1",
    Child: "c2",
  });
  await retireTestField(ctx, "Sales_Orders", "Gone");
  const order = await service.get(
    "Sales_Orders",
    await service.convertDocument("Quotes", id, "Sales_Orders"),
  );
  expect(order.fields).toMatchObject({
    Way: null,
    Several: ["a"],
    Long: null,
    Kind: null,
    Head: "h1",
    Child: null,
  });
  expect(order.fields.Gone ?? null).toBeNull();
});

/** An order made from a quote with these values, and what the order holds of them. */
async function converted(ctx: OrgContext, values: RecordInput) {
  const service = createFixtureRecordService(ctx);
  const { id } = await document(ctx, "Quotes", values);
  const order = await service.convertDocument("Quotes", id, "Sales_Orders");
  return (await service.get("Sales_Orders", order)).fields;
}
const both = async (ctx: OrgContext, ...fields: NewField[]) => {
  for (const module of ["Quotes", "Sales_Orders"]) await addTestFields(ctx, module, fields);
};
const saveRule = async (ctx: OrgContext, field: string, criteria: Criteria) => {
  const { fields, revision } =
    await createFixtureRecordService(ctx).getModuleProjection("Sales_Orders");
  const idOf = (name: string) => fields.find(({ apiName }) => apiName === name)?.id ?? "";
  const rule = {
    ...{ field: idOf(field), message: "Refused", executesOn: "create_edit", active: true },
    criteria: renameCriteria(criteria, idOf),
  } as const;
  const command = { type: "validationRule.save", rule } as CustomizationCommand;
  await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    "Sales_Orders",
    { expectedRevision: revision, command },
    [command.type],
  );
};

it("leaves out a link to a record that was deleted", async () => {
  const ctx = context();
  const product = everyField.filter(({ apiName }) => apiName === "Product");
  await both(ctx, ...product, text("Plain"));
  const service = createFixtureRecordService(ctx);
  const gone = await service.create("Products", { Product_Name: "Gone" });
  const { id } = await document(ctx, "Quotes", {
    Product: { module: "Products", id: gone.id },
    Plain: "p",
  });
  await service.delete("Products", [gone.id]);
  const order = await service.convertDocument("Quotes", id, "Sales_Orders");
  const { fields } = await service.get("Sales_Orders", order);
  expect(fields).toMatchObject({ Product: null, Plain: "p" });
});

it.each([
  ["Road", { Created: ["Road"], "-None-": ["Sea"] }, "Road"],
  ["Sea", { Created: ["Road"] }, null],
])("holds %s to the status the new document gets", async (value, values, expected) => {
  const ctx = context();
  await both(ctx, { ...list("Delivery", "Road", "Sea"), required: true } as NewField);
  await mapTestFields(ctx, "Sales_Orders", ["Status", "Delivery"], values as never);
  expect((await converted(ctx, { Delivery: value })).Delivery).toBe(expected);
});

it("keeps the options of a list that fit the status", async () => {
  const ctx = context();
  const more = { dataType: "multiselectpicklist", acceptsJsonArray: true };
  await both(ctx, { ...list("Ways", "Road", "Sea"), ...more } as NewField);
  await mapTestFields(ctx, "Sales_Orders", ["Status", "Ways"], { Created: ["Road"] });
  expect((await converted(ctx, { Ways: ["Road", "Sea"] })).Ways).toEqual(["Road"]);
});

it("leaves out a value that does not allow what the document always took over", async () => {
  const ctx = context();
  await both(ctx, list("Region", "North", "South"));
  await mapTestFields(ctx, "Sales_Orders", ["Region", "Carrier"], { North: ["DHL"] });
  const order = await converted(ctx, { Region: "North", Carrier: "UPS" });
  expect(order).toMatchObject({ Region: null, Carrier: "UPS" });
});

it("leaves out a value that a validation rule of the new document refuses", async () => {
  const ctx = context();
  await both(ctx, text("Code"), text("Plain"));
  await saveRule(ctx, "Code", { field: "Code", comparator: "equal", value: "bad" });
  expect(await converted(ctx, { Code: "bad", Plain: "p" })).toMatchObject({
    Code: null,
    Plain: "p",
  });
  // The message may stand at another field than the value it is about.
  await saveRule(ctx, "Subject", { field: "Plain", comparator: "equal", value: "bad" });
  expect(await converted(ctx, { Code: "good", Plain: "bad" })).toMatchObject({
    Code: "good",
    Plain: null,
  });
  // A rule that refuses the document without any of them stops it as before.
  await saveRule(ctx, "Subject", { field: "Subject", comparator: "equal", value: "Agreed" });
  await expect(converted(ctx, { Code: "good" })).rejects.toMatchObject({ reason: "rule" });
});

it("leaves out only what the broken rules read, also through formulas", async () => {
  const ctx = context();
  const amount = (apiName: string, more: object = {}) =>
    ({ ...fieldBase, apiName, label: apiName, dataType: "currency", ...more }) as NewField;
  const formula = (apiName: string, expression: string) =>
    amount(apiName, {
      ...{ readOnly: true, massUpdate: false },
      formula: { expression, blank: "empty" },
    });
  await both(ctx, text("Code"), text("Plain"), text("Other"), amount("Cost"));
  await addTestFields(ctx, "Sales_Orders", [
    formula("Double", `\${Cost} * 2`),
    formula("Twice", `\${Double} * 2`),
  ]);
  const values = { Code: "good", Plain: "keep", Other: "o", Cost: 1 };
  // The message stands at a value that is fine, which another rule reads that is not broken.
  await saveRule(ctx, "Plain", { field: "Code", comparator: "equal", value: "bad" });
  await saveRule(ctx, "Plain", { field: "Other", comparator: "equal", value: "bad" });
  expect(await converted(ctx, { ...values, Code: "bad" })).toMatchObject({ ...values, Code: null });
  await saveRule(ctx, "Subject", { field: "Twice", comparator: "greater_than", value: 200 });
  expect(await converted(ctx, { ...values, Cost: 60 })).toMatchObject({ ...values, Cost: null });
  expect(await converted(ctx, { ...values, Cost: 60, Code: "bad" })).toMatchObject({
    ...values,
    ...{ Cost: null, Code: null },
  });
});

it("keeps the values of alternatives that do not hold", async () => {
  const ctx = context();
  await both(ctx, text("Code"), text("Other"), text("Plain"), text("Deep"));
  const is = (field: string, value = "bad") => ({ field, comparator: "equal", value }) as const;
  const group = (groupOperator: "and" | "or", ...parts: Criteria[]) =>
    ({ groupOperator, group: parts }) as Criteria;
  const values = { Code: "good", Other: "o", Plain: "p", Deep: "d" };
  await saveRule(ctx, "Subject", group("or", is("Code"), is("Other")));
  expect(await converted(ctx, { ...values, Code: "bad" })).toMatchObject({ ...values, Code: null });
  expect(await converted(ctx, { ...values, Code: "bad", Other: "bad" })).toMatchObject({
    ...values,
    ...{ Code: null, Other: null },
  });
  // All parts of a group that holds are to blame, none of a group that does not.
  await saveRule(
    ctx,
    "Subject",
    group(
      "or",
      group("and", is("Plain", "x"), is("Deep", "x")),
      group("and", is("Plain", "x"), is("Code", "y")),
    ),
  );
  expect(await converted(ctx, { ...values, Plain: "x", Deep: "x" })).toMatchObject({
    ...values,
    ...{ Plain: null, Deep: null },
  });
});

it("hides the parts of an address with it", async () => {
  const ctx = context();
  await both(ctx, {
    ...{ ...fieldBase, apiName: "Site", label: "Site", dataType: "address", massUpdate: false },
    views: { ...fieldBase.views, quickCreate: false },
  } as NewField);
  const { id } = await document(ctx, "Quotes", { Site_City: "Ankara" });
  const convert = async (...modules: string[]) => {
    const service = createFixtureRecordService(ctx, {
      fieldRestrictions: async () => ({
        masked: undefined,
        hidden: modules.map((module) => ({ module, field: "Site", profileId: "p" })),
      }),
    });
    const order = await service.convertDocument("Quotes", id, "Sales_Orders");
    const { fields } = await service.get("Sales_Orders", order);
    await service.delete("Sales_Orders", [order]);
    return fields.Site_City ?? null;
  };
  expect(await convert()).toBe("Ankara");
  expect(await convert("Quotes")).toBeNull();
  expect(await convert("Quotes", "Sales_Orders")).toBe("Ankara");
});

it("does not ask for an own field that is required and empty", async () => {
  const ctx = context();
  await addTestFields(ctx, "Quotes", [text("Code")]);
  await addTestFields(ctx, "Sales_Orders", [text("Code", { required: true, maxLength: 3 })]);
  expect((await converted(ctx, { Code: "long one" })).Code).toBeNull();
});

it("does not show in the new document what the person may not read in the source", async () => {
  const ctx = context();
  for (const module of ["Quotes", "Sales_Orders"])
    await addTestFields(ctx, module, [text("Secret"), text("Both_Hidden"), text("Plain")]);
  const { id } = await document(ctx, "Quotes", {
    Secret: "s1",
    Both_Hidden: "s2",
    Plain: "p",
  });
  const userId = "restricted";
  const snapshot = buildAccessSnapshot({
    orgId: ctx.orgId,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: [
      { module: "Quotes", field: "Secret", access: "hidden" },
      { module: "Quotes", field: "Both_Hidden", access: "hidden" },
      { module: "Sales_Orders", field: "Both_Hidden", access: "hidden" },
    ],
    roles: [{ id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: false }],
    members: [userId, ctx.userId].map((member) => ({
      userId: member,
      roleId: "ceo",
      profileId: "p",
    })),
    groupMembers: [],
    defaults: [{ module: "Quotes", level: "public_read" }],
    rules: [],
  });
  const orderId = await createFixtureRecordService(
    { ...ctx, userId, role: "member" },
    { access: async () => snapshot },
  ).convertDocument("Quotes", id, "Sales_Orders");
  const { fields } = await createFixtureRecordService(ctx).get("Sales_Orders", orderId);
  // Hidden in both it stays hidden, so the order keeps it for those who may read it.
  expect(fields).toMatchObject({ Secret: null, Both_Hidden: "s2", Plain: "p" });
});

const mask = (style: MaskStyle, count: number | null = null, ...profiles: string[]) => ({
  ...{ type: "text" as const, style, count, profiles },
});
const hide = (module: string, profileId: string) => ({ module, field: "Secret", profileId });
type Rule = ReturnType<typeof mask>;
it.each<[string, { from?: Rule; to?: Rule; hidden?: ReturnType<typeof hide>[] }, boolean]>([
  ["restricts nobody", {}, true],
  ["masks the source only", { from: mask("full") }, false],
  ["masks both alike", { from: mask("first", 4, "a"), to: mask("first", 4, "a") }, true],
  [
    "lifts the mask there for more",
    { from: mask("full", null, "a"), to: mask("full", null, "a", "b") },
    false,
  ],
  [
    "lifts the mask there for fewer",
    { from: mask("full", null, "a", "b"), to: mask("full", null, "a") },
    true,
  ],
  ["covers less there", { from: mask("full"), to: mask("last", 4) }, false],
  ["covers fewer characters there", { from: mask("first", 5), to: mask("first", 4) }, false],
  ["covers the other end there", { from: mask("first", 4), to: mask("last", 4) }, false],
  ["covers more there", { from: mask("first", 4), to: mask("full") }, true],
  ["masks the target only", { to: mask("last", 4) }, true],
  ["hides the source only", { hidden: [hide("Quotes", "p")] }, false],
  ["hides both", { hidden: [hide("Quotes", "p"), hide("Sales_Orders", "p")] }, true],
  [
    "hides it from other profiles there",
    { hidden: [hide("Quotes", "p"), hide("Sales_Orders", "q")] },
    false,
  ],
  [
    "hides the source and masks the target",
    { to: mask("first", 3), hidden: [hide("Quotes", "p")] },
    false,
  ],
  [
    "hides the source and masks the target completely",
    { to: mask("full"), hidden: [hide("Quotes", "p")] },
    false,
  ],
])("decides by the settings of all profiles: %s", async (_name, rules, copied) => {
  const ctx = context();
  for (const module of ["Quotes", "Sales_Orders"])
    await addTestFields(ctx, module, [text("Secret")]);
  const { id } = await document(ctx, "Quotes", { Secret: "ABCDEFGHIJ" });
  const { from, to, hidden = [] } = rules;
  const masked = {
    ...(from ? { Quotes: { Secret: from } } : {}),
    ...(to ? { Sales_Orders: { Secret: to } } : {}),
  };
  // Nothing is hidden from the one who converts.
  const service = createFixtureRecordService(ctx, {
    fieldRestrictions: async () => ({ masked, hidden }),
  });
  const order = await service.convertDocument("Quotes", id, "Sales_Orders");
  const { fields } = await createFixtureRecordService(ctx).get("Sales_Orders", order);
  expect(fields.Secret ?? null).toBe(copied ? "ABCDEFGHIJ" : null);
});

it("names the same fields to those who ask where values are copied", async () => {
  const ctx = context();
  await addTestFields(ctx, "Quotes", [...everyField, text("Only_Here")]);
  await addTestFields(ctx, "Sales_Orders");
  const service = createFixtureRecordService(ctx);
  const fields = new Map<string, Awaited<ReturnType<typeof service.getModule>>["fields"]>();
  for (const module of ["Quotes", "Sales_Orders", "Invoices"])
    fields.set(module, (await service.getModule(module)).fields);
  const names = conversionCopies("Quotes", (module) => fields.get(module) ?? [])
    .filter(({ module }) => module === "Sales_Orders")
    .map(({ to }) => to);
  expect(names).toEqual(expect.arrayContaining(["Carrier", "Memo", "Choice", "Product"]));
  for (const name of ["Note", "Number", "Total", "Photos", "Papers", "Only_Here"])
    expect(names).not.toContain(name);
});
