import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { CustomizationCommand } from "../customization/commands";
import { CustomizationService } from "../customization/service";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  mapTestFields,
  type NewField,
} from "../customization/test-fields";
import type { FieldRestrictions } from "../masking/model";
import type { OrgContext } from "../tenancy/types";
import type { RecordInput } from "./contract";
import { createFixtureRecordService } from "./fixture";
import { fixtureCustomizationPort } from "./fixture/metadata-projection";

type Source = "Quotes" | "Sales_Orders";
type Target = "Sales_Orders" | "Invoices";
const conversions = [
  ["Quotes", "Sales_Orders"],
  ["Quotes", "Invoices"],
  ["Sales_Orders", "Invoices"],
] as const;
const LINES = {
  Quotes: "Quoted_Items",
  Sales_Orders: "Ordered_Items",
  Invoices: "Invoiced_Items",
} as const;

/** What both documents have, by the name in the source; the amounts make its total. */
const agreed = {
  ...{ Subject: "Agreed", Terms_and_Conditions: "terms", Description: "private" },
  ...{ Discount: 1, Adjustment: 2, Billing_Street: "Street", Billing_City: "City" },
  ...{ Shipping_Street: "Other street", Shipping_Country: "Afghanistan" },
};

async function setup() {
  const ctx: OrgContext = {
    ...{ orgId: randomUUID(), orgSlug: "converted", orgName: "Converted", userId: "admin" },
    role: "admin",
  };
  const plain = createFixtureRecordService(ctx, {
    listMemberIds: async () => ["admin", "seller"],
  });
  const add = async (module: string, values: RecordInput) => ({
    ...{ module, id: (await plain.create(module, values)).id },
  });
  const account = await add("Accounts", { Account_Name: "Buyer" });
  const contact = await add("Contacts", { Last_Name: "Person", Account_Name: account });
  const deal = await add("Deals", {
    ...{ Deal_Name: "Deal", Account_Name: account, Stage: "Qualification" },
    Closing_Date: "2031-01-31",
  });
  const product = await add("Products", { Product_Name: "Part", Unit_Price: 5 });
  /** What the new document holds when an administrator converts under these settings. */
  const converted = async (
    source: Source,
    target: Target,
    restrictions?: Partial<FieldRestrictions>,
    more: RecordInput = {},
  ) => {
    const { id } = await plain.create(source, {
      ...agreed,
      ...{ Account_Name: account, Contact_Name: contact, Deal_Name: deal, Owner: "seller" },
      [LINES[source]]: [{ Product_Name: product, Quantity: 10, List_Price: 5 }],
      ...(source === "Sales_Orders" ? { Sales_Commission: 9 } : {}),
      ...more,
    } as RecordInput);
    const service = createFixtureRecordService(
      ctx,
      restrictions && {
        fieldRestrictions: async () => ({ masked: undefined, hidden: [], ...restrictions }),
      },
    );
    return (await plain.get(target, await service.convertDocument(source, id, target))).fields;
  };
  return { ctx, converted, account, contact, deal };
}
const hide = (module: string, ...fields: string[]) =>
  fields.map((field) => ({ module, field, profileId: "p" }));
const customizer =
  (ctx: OrgContext) =>
  async (command: (idOf: (name: string) => string) => CustomizationCommand) => {
    const { fields, revision } =
      await createFixtureRecordService(ctx).getModuleProjection("Sales_Orders");
    const made = command((name) => fields.find(({ apiName }) => apiName === name)?.id ?? "");
    await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      "Sales_Orders",
      { expectedRevision: revision, command: made },
      [made.type],
    );
  };
/** Orders that meet all of these are refused. */
const refuse = (ctx: OrgContext, message: string, ...parts: [string, string | null][]) =>
  customizer(ctx)((idOf) => {
    const group = parts.map(([name, value]) => ({
      ...{ field: idOf(name), value, comparator: value === null ? "is_empty" : "equal" },
    }));
    return {
      type: "validationRule.save",
      rule: {
        ...{ field: idOf("Subject"), message, executesOn: "create_edit", active: true },
        criteria: group.length > 1 ? { groupOperator: "and", group } : group[0],
      },
    } as unknown as CustomizationCommand;
  });
const addBoth = async (ctx: OrgContext, field: object) => {
  for (const module of ["Quotes", "Sales_Orders"])
    await addTestFields(ctx, module, [{ ...fieldBase, ...field } as NewField]);
};
const code = { apiName: "Code", label: "Code", dataType: "text", maxLength: 50 };

/** Apart from what every new record has of its own. */
const comparable = (fields: RecordInput, target: Target) => {
  const own = /^(id|.*_Number|.*_Time|Quote_Name|Sales_Order)$/;
  const lines = (fields[LINES[target]] as unknown as { id: string }[]).map(
    ({ id: _id, ...line }) => line,
  );
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([name]) => !own.test(name))),
    lines,
    [LINES[target]]: null,
  };
};

it.each(conversions)(
  "carries everything from %s to %s while nothing is restricted",
  async (source, target) => {
    const { converted, account, contact, deal } = await setup();
    const before = await converted(source, target);
    expect(before).toMatchObject({
      ...agreed,
      ...{ Account_Name: account, Contact_Name: contact, Owner: "seller", Grand_Total: 51 },
      [target === "Invoices" ? "Deal_Name__s" : "Deal_Name"]: deal,
      ...(source === "Sales_Orders" ? { Sales_Commission: 9 } : {}),
    });
    // Nor does it matter what is restricted elsewhere, or in both documents.
    for (const restrictions of [
      {},
      { hidden: hide("Leads", "Description") },
      { hidden: hide(target, "Description", "Terms_and_Conditions") },
      { hidden: [...hide(source, "Description"), ...hide(target, "Description")] },
    ])
      expect(comparable(await converted(source, target, restrictions), target)).toEqual(
        comparable(before, target),
      );
  },
);

it.each(conversions)(
  "leaves out what would be read better in the new document from %s to %s",
  async (source, target) => {
    const { converted } = await setup();
    const deal = target === "Invoices" ? "Deal_Name__s" : "Deal_Name";
    const fields = await converted(source, target, {
      hidden: hide(source, "Description", "Contact_Name", "Deal_Name", "Sales_Commission"),
      masked: {
        [source]: {
          Terms_and_Conditions: { type: "textarea", style: "full", count: null, profiles: [] },
        },
      } as unknown as FieldRestrictions["masked"],
    });
    for (const name of ["Description", "Contact_Name", deal, "Terms_and_Conditions"])
      expect(fields[name] ?? null, name).toBeNull();
    expect(fields.Sales_Commission ?? null).toBeNull();
    expect(fields).toMatchObject({ Subject: "Agreed", Billing_Street: "Street", Grand_Total: 51 });
  },
);

it("takes for hidden in an address what reading hides, in both documents", async () => {
  const { ctx, converted } = await setup();
  const order = (...hidden: FieldRestrictions["hidden"]) =>
    converted("Quotes", "Sales_Orders", { hidden });
  // A standard address has parts of their own: hiding it hides none of them from a reader.
  const open = await order(...hide("Quotes", "Billing_Address"));
  expect(open.Billing_Street).toBe("Street");
  const hiddenThere = hide("Sales_Orders", "Billing_Address");
  const closed = await order(...hide("Quotes", "Billing_Street"), ...hiddenThere);
  expect(closed.Billing_Street).toBeNull();
  const snapshot = buildAccessSnapshot({
    ...{ orgId: ctx.orgId, userId: "seller", version: 1 },
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: hiddenThere.map(({ module, field }) => ({ module, field, access: "hidden" })),
    roles: [{ id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId: "seller", roleId: "ceo", profileId: "p" }],
    ...{ groupMembers: [], defaults: [], rules: [] },
  });
  const reader = createFixtureRecordService(
    { ...ctx, userId: "seller", role: "member" },
    { access: async () => snapshot },
  );
  const read = await reader.get("Sales_Orders", String(open.id));
  expect(read.fields.Billing_Street).toBe("Street");
});

it.each(conversions)(
  "still carries what %s cannot give to %s otherwise",
  async (source, target) => {
    const { converted, account } = await setup();
    const fields = await converted(source, target, {
      hidden: hide(
        source,
        ...["Subject", "Account_Name", "Owner", "Discount", "Discount_Percentage", "Adjustment"],
        ...["Header_Tax", LINES[source]],
      ),
    });
    expect(fields).toMatchObject({
      ...{ Subject: "Agreed", Account_Name: account, Owner: "seller", Grand_Total: 51 },
      ...{ Discount: 1, Adjustment: 2, [LINES[target]]: [{ Quantity: 10, List_Price: 5 }] },
    });
    if (target === "Sales_Orders") expect(fields.Quote_Name).toMatchObject({ module: "Quotes" });
  },
);

it("carries a hidden value that the new document requires or a rule of it asks for", async () => {
  const { ctx, converted } = await setup();
  const customize = customizer(ctx);
  const hidden = hide("Quotes", "Description", "Terms_and_Conditions", "Carrier");
  await customize((idOf) => ({
    ...{ type: "field.patch", fieldId: idOf("Description"), properties: { required: true } },
  }));
  expect(await converted("Quotes", "Sales_Orders", { hidden })).toMatchObject({
    ...{ Description: "private", Terms_and_Conditions: null },
  });
  await customize(
    (idOf) =>
      ({
        type: "validationRule.save",
        rule: {
          ...{ field: idOf("Subject"), message: "No terms", executesOn: "create_edit" },
          active: true,
          criteria: { field: idOf("Terms_and_Conditions"), comparator: "is_empty", value: null },
        },
      }) as unknown as CustomizationCommand,
  );
  expect(await converted("Quotes", "Sales_Orders", { hidden }, { Carrier: "UPS" })).toMatchObject({
    ...{ Description: "private", Terms_and_Conditions: "terms", Carrier: null },
  });
  await expect(
    converted("Quotes", "Sales_Orders", { hidden }, { Terms_and_Conditions: null }),
  ).rejects.toMatchObject({ reason: "rule" });
});

it("brings a held back value along before it drops one that is fine", async () => {
  const { ctx, converted } = await setup();
  await addBoth(ctx, code);
  await refuse(ctx, "Both", ["Description", null], ["Code", "A"]);
  await refuse(ctx, "No code", ["Code", null]);
  const hidden = hide("Quotes", "Description", "Terms_and_Conditions");
  expect(await converted("Quotes", "Sales_Orders", { hidden }, { Code: "A" })).toMatchObject({
    ...{ Description: "private", Code: "A", Terms_and_Conditions: null },
  });
});

it("keeps a choice that is allowed by a parent that was held back", async () => {
  const { ctx, converted } = await setup();
  await addBoth(ctx, {
    ...{ apiName: "Delivery", label: "Delivery", dataType: "picklist" },
    picklist: fieldOptions("Road", "Sea"),
  });
  await mapTestFields(ctx, "Sales_Orders", ["Carrier", "Delivery"], {
    ...{ UPS: ["Road"], "-None-": ["Sea"] },
  });
  await refuse(ctx, "No delivery", ["Delivery", null]);
  const hidden = hide("Quotes", "Carrier", "Description");
  expect(
    await converted("Quotes", "Sales_Orders", { hidden }, { Carrier: "UPS", Delivery: "Road" }),
  ).toMatchObject({ Carrier: "UPS", Delivery: "Road", Description: null });
});

it("drops nothing for good while a value is still held back, and tells the first refusal", async () => {
  const { ctx, converted } = await setup();
  await addBoth(ctx, code);
  // Alone the first one is met by dropping the code, which the second one then misses.
  await refuse(ctx, "Code", ["Code", "A"], ["Carrier", null]);
  await refuse(ctx, "No code or terms", ["Code", null], ["Terms_and_Conditions", null]);
  const hidden = hide("Quotes", "Carrier", "Terms_and_Conditions");
  const more = { Carrier: "UPS", Code: "A" };
  expect(await converted("Quotes", "Sales_Orders", { hidden }, more)).toMatchObject(more);
  await refuse(ctx, "Never", ["Subject", "Agreed"]);
  const message = async (restrictions?: Partial<FieldRestrictions>) =>
    converted("Quotes", "Sales_Orders", restrictions, more).then(
      () => "",
      (error: { fieldErrors: unknown }) => JSON.stringify(error.fieldErrors),
    );
  const plain = await message();
  expect(plain).toContain("Never");
  expect(await message({ hidden })).toBe(plain);
});
