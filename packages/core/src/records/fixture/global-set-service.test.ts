import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CustomizationService, type FieldUse } from "../../customization/service";
import { addTestFields, fieldBase, mapTestFields } from "../../customization/test-fields";
import type { OrgContext } from "../../tenancy/types";
import { GlobalSetService } from "./global-set-service";
import { createFixtureRecordService } from "./index";
import { fixtureCustomizationPort } from "./metadata-projection";

type Uses = (module: string, fieldId: string, values?: readonly string[]) => Promise<FieldUse[]>;

function setup(role: OrgContext["role"] = "admin", uses: Uses = async () => []) {
  const ctx: OrgContext = {
    ...{ orgId: randomUUID(), orgSlug: "sets", orgName: "Sets", userId: "admin", role },
    timeZone: "Europe/Istanbul",
  };
  const records = createFixtureRecordService(ctx, { listMemberIds: async () => ["admin"] });
  const port = fixtureCustomizationPort();
  const sets = new GlobalSetService(ctx, undefined, { usesOf: uses });
  const customization = new CustomizationService(
    ...([ctx, port, true, undefined, undefined, undefined, uses] as const),
  );
  const fieldOf = async (module: string, name: string) => {
    const field = (await records.getModuleProjection(module)).fields.find(
      ({ apiName }) => apiName === name,
    );
    if (!field) throw new Error(`No field ${name}.`);
    return field;
  };
  const optionsOf = async (module: string, name: string) =>
    (await fieldOf(module, name)).picklist?.map(({ displayValue }) => displayValue);
  const patch = async (
    module: string,
    name: string,
    properties: Record<string, unknown>,
    replaceValues?: Record<string, string>,
  ) =>
    customization.execute(
      module,
      {
        expectedRevision: (await records.getModuleProjection(module)).revision,
        command: {
          type: "field.patch",
          fieldId: (await fieldOf(module, name)).id,
          properties,
          ...(replaceValues ? { replaceValues } : {}),
        },
      },
      ["field.patch"],
    );
  /** Changes what the set holds, starting from what it holds now. */
  const change = async (
    id: string,
    next: (values: { value?: string; label: string }[]) => { value?: string; label: string }[] = (
      values,
    ) => values,
    more: Record<string, unknown> = {},
  ) => {
    const { name, description, values, unused, alphabetical, colors, revision } =
      await sets.read(id);
    const given = (list: typeof values) =>
      list.map(({ storedValue, displayValue, color }) => ({
        ...{ value: storedValue, label: displayValue },
        ...(color ? { color } : {}),
      }));
    await sets.save(id, revision, {
      ...{ name, description, alphabetical, colors, unused: given(unused) },
      ...{ values: next(given(values)), ...more },
    });
  };
  const lead = (fields: Record<string, unknown>) =>
    records.create("Leads", { Last_Name: "Yılmaz", Company: "Synthetic", ...fields } as never);
  const account = (fields: Record<string, unknown>) =>
    records.create("Accounts", { Account_Name: "Synthetic", ...fields } as never);
  return { ctx, records, port, sets, fieldOf, optionsOf, patch, change, lead, account };
}
const labels = (...names: string[]) => names.map((label) => ({ label }));
const picklist = (apiName: string, globalSet: string) => ({
  ...{ ...fieldBase, apiName, label: apiName, dataType: "picklist" as const, globalSet },
});

/** A set that a pick list of leads and a multi-select of accounts share. */
async function shared(t = setup()) {
  const id = await t.sets.create({ name: "Bölge", values: labels("Marmara", "Ege", "İç Anadolu") });
  await addTestFields(t.ctx, "Leads", [picklist("Region", id)]);
  await addTestFields(t.ctx, "Accounts", [
    { ...picklist("Regions", id), dataType: "multiselectpicklist", acceptsJsonArray: true },
  ]);
  return { ...t, id };
}

describe("the demand of products", () => {
  async function ordered(t = setup()) {
    const part = (await t.records.create("Products", { Product_Name: "Part", Unit_Price: 10 })).id;
    const binned = (await t.records.create("Products", { Product_Name: "Bin", Unit_Price: 10 })).id;
    const buyer = (await t.account({})).id;
    const order = async (Status: string, ...rows: [string, number][]) =>
      (
        await t.records.create("Sales_Orders", {
          ...{ Subject: "Order", Status, Account_Name: { module: "Accounts", id: buyer } },
          Ordered_Items: rows.map(([id, Quantity]) => ({
            ...{ Product_Name: { module: "Products", id }, Quantity, List_Price: 10 },
          })),
        } as never)
      ).id;
    const demand = async (id = part) => (await t.records.get("Products", id)).fields.Qty_in_Demand;
    const restore = async (module: string) => {
      const { entries } = await t.records.recycleBin.list({ module });
      await t.records.recycleBin.restore(entries.map(({ id }) => id));
    };
    const statuses = ((await t.fieldOf("Sales_Orders", "Status")).picklist ?? []).map(
      ({ storedValue }) => storedValue,
    );
    return { ...t, part, binned, order, demand, restore, statuses };
  }

  it("follows an option that is replaced on all orders, the recycle bin included", async () => {
    const t = await ordered();
    await t.order("Created", [t.part, 7], [t.binned, 2]);
    await t.order("Approved", [t.part, 1]);
    await t.records.delete("Sales_Orders", [await t.order("Created", [t.part, 30])]);
    await t.records.delete("Products", [t.binned]);
    expect(await t.demand()).toBe(8);
    const before = await t.records.get("Products", t.part);
    const names = t.statuses.filter((name) => name !== "Created");
    const set = await t.sets.create({ name: "States", values: labels(...names) });
    await t.patch("Sales_Orders", "Status", { globalSet: set }, { Created: "Cancelled" });
    expect(await t.demand()).toBe(1);
    // Like the replacement, it is no edit of anybody.
    const { fields } = await t.records.get("Products", t.part);
    expect([fields.Modified_Time, fields.Modified_By]).toEqual([
      before.fields.Modified_Time,
      before.fields.Modified_By,
    ]);
    await t.restore("Products");
    expect(await t.demand(t.binned)).toBe(0);
    await t.restore("Sales_Orders");
    expect(await t.demand()).toBe(1);
  });

  it("counts again what is opened by a changed set", async () => {
    const t = await ordered();
    const names = t.statuses.filter((name) => name !== "Cancelled");
    const set = await t.sets.create({ name: "States", values: labels(...t.statuses) });
    await t.patch("Sales_Orders", "Status", { globalSet: set });
    await t.order("Cancelled", [t.part, 7]);
    await t.order("Created", [t.part, 1]);
    await t.records.delete("Sales_Orders", [await t.order("Cancelled", [t.part, 30])]);
    expect(await t.demand()).toBe(1);
    await t.change(set, () => labels(...names), { replace: { Cancelled: "Created" } });
    expect(await t.demand()).toBe(8);
    await t.restore("Sales_Orders");
    expect(await t.demand()).toBe(38);
  });
});

describe("global sets", () => {
  it("start with the ready-made ones, which the address fields use", async () => {
    const { sets, optionsOf } = setup();
    const list = await sets.list();
    expect(list.map(({ id, ready }) => [id, ready])).toEqual([
      ["Source__s", true],
      ["Industry__s", true],
      ["Country__s", true],
      ["States__s", true],
    ]);
    expect(list[0]?.usedIn).toEqual([]);
    expect(list[2]?.usedIn.map(({ module }) => module).sort()).toEqual([
      ...["Accounts", "Contacts", "Invoices", "Leads"],
      ...["Partner_Companies", "Purchase_Orders", "Quotes", "Sales_Orders", "Vendors"],
    ]);
    expect((await optionsOf("Leads", "Country"))?.slice(0, 2)).toEqual(["-None-", "Afghanistan"]);
    await expect(sets.remove("Source__s")).rejects.toMatchObject({
      messageKey: "globalSetReady",
    });
  });

  it("are for whoever may customize modules", async () => {
    const { sets } = setup("member" as OrgContext["role"]);
    await expect(sets.list()).rejects.toMatchObject({ code: "permission_denied" });
    await expect(sets.create({ name: "A", values: labels("a") })).rejects.toThrow();
  });

  it("give several modules one list, and a new name leaves the records right", async () => {
    const t = await shared();
    const lead = await t.lead({ Region: "Ege" });
    const account = await t.account({ Regions: ["Ege", "Marmara"] });
    await t.change(t.id, (values) =>
      values.map((one) => (one.label === "Ege" ? { ...one, label: "Ege Bölgesi" } : one)),
    );
    for (const [module, name] of [
      ["Leads", "Region"],
      ["Accounts", "Regions"],
    ] as const)
      expect(await t.optionsOf(module, name)).toEqual(["Marmara", "Ege Bölgesi", "İç Anadolu"]);
    expect((await t.records.get("Leads", lead.id)).fields.Region).toBe("Ege");
    expect((await t.records.get("Accounts", account.id)).fields.Regions).toEqual([
      "Ege",
      "Marmara",
    ]);
    const [row] = (await t.sets.list()).filter(({ ready }) => !ready);
    expect(row).toMatchObject({ id: "Bolge", name: "Bölge", createdBy: "admin", revision: 2 });
    expect(row?.usedIn.map(({ module }) => module).sort()).toEqual(["Accounts", "Leads"]);
    expect(t.port.auditEntries(t.ctx.orgId, "Leads").at(-1)).toMatchObject({
      operation: "globalSet.save",
      targetIds: [t.id],
    });
  });

  it("ask for another value before one that records hold is taken away", async () => {
    const t = await shared();
    const lead = await t.lead({ Region: "Ege" });
    const gone = await t.lead({ Region: "Ege" });
    await t.records.delete("Leads", [gone.id]);
    const account = await t.account({ Regions: ["Ege", "Marmara"] });
    const drop = (values: { value?: string; label: string }[]) =>
      values.filter(({ label }) => label !== "Ege");
    const unused = [{ value: "Ege", label: "Ege" }];
    expect(await t.sets.impact(t.id, ["Ege", "İç Anadolu"])).toEqual([
      { value: "Ege", label: "Ege", records: 3, uses: [] },
      { value: "İç Anadolu", label: "İç Anadolu", records: 0, uses: [] },
    ]);
    await expect(t.change(t.id, drop, { unused })).rejects.toMatchObject({
      messageKey: "optionInUse",
    });
    // Nothing of the refused change is left in any module.
    expect(await t.optionsOf("Leads", "Region")).toContain("Ege");
    expect((await t.sets.read(t.id)).revision).toBe(1);
    await expect(
      t.change(t.id, drop, { unused, replace: { Ege: "Ankara" } }),
    ).rejects.toMatchObject({ messageKey: "globalSetReplacement" });

    const before = (await t.records.get("Leads", lead.id)).fields.Modified_Time;
    await t.change(t.id, drop, { unused, replace: { Ege: "Marmara" } });
    expect((await t.records.get("Leads", lead.id)).fields).toMatchObject({
      Region: "Marmara",
      Modified_Time: before,
    });
    expect((await t.records.get("Accounts", account.id)).fields.Regions).toEqual(["Marmara"]);
    const { entries } = await t.records.recycleBin.list({});
    await t.records.recycleBin.restore(entries.map(({ id }) => id));
    expect((await t.records.get("Leads", gone.id)).fields.Region).toBe("Marmara");
    expect((await t.sets.read(t.id)).unused).toEqual([{ displayValue: "Ege", storedValue: "Ege" }]);
    // The name typed again is the old value.
    await t.change(t.id, (values) => [...values, { label: "ege" }]);
    expect(await t.sets.read(t.id)).toMatchObject({
      values: [{}, {}, { displayValue: "ege", storedValue: "Ege" }],
      unused: [],
    });
  });

  it("move defaults and mappings along with a replaced value", async () => {
    const t = await shared();
    await t.patch("Leads", "Region", { defaultValue: "Ege" });
    await mapTestFields(t.ctx, "Leads", ["Lead_Source", "Region"], {
      Advertisement: ["Ege", "Marmara"],
      "Cold Call": ["Ege"],
    });
    await t.change(t.id, (values) => values.filter(({ label }) => label !== "Ege"), {
      replace: { Ege: "Marmara" },
    });
    expect((await t.fieldOf("Leads", "Region")).defaultValue).toBe("Marmara");
    const { fieldDependencies } = await t.port.readEffective(t.ctx.orgId, "Leads");
    expect(fieldDependencies[0]?.values).toEqual({
      Advertisement: ["Marmara"],
      "Cold Call": ["Marmara"],
    });
    // Without a replacement a default just ends.
    await t.patch("Leads", "Region", { defaultValue: "Marmara" });
    await t.change(t.id, (values) => values.filter(({ label }) => label !== "Marmara"));
    expect((await t.fieldOf("Leads", "Region")).defaultValue).toBeUndefined();
    await expect(t.patch("Leads", "Region", { defaultValue: "Ege" })).rejects.toMatchObject({
      messageKey: "defaultMisfit",
    });
  });

  it("keep a value that a rule names", async () => {
    const uses: Uses = async (module, _field, values) =>
      module === "Leads" && values?.includes("Ege")
        ? [{ kind: "workflow", name: "Ege kuralı" }]
        : [];
    const t = await shared(setup("admin", uses));
    await expect(
      t.change(t.id, (values) => values.filter(({ label }) => label !== "Ege")),
    ).rejects.toMatchObject({
      messageKey: "valueInUse",
      messageValues: { option: "Ege", uses: "Ege kuralı" },
    });
    await t.change(t.id, (values) => values.filter(({ label }) => label !== "Marmara"));
  });

  it("show the names in order and the colours only when asked to", async () => {
    const t = await shared();
    const colored = (values: { value?: string; label: string }[]) =>
      [...values, { label: "Çukurova" }, { label: "Doğu" }].map((one) => ({
        ...one,
        color: "blue",
      }));
    await t.change(t.id, colored, { alphabetical: true });
    const field = await t.fieldOf("Leads", "Region");
    expect(field.picklist?.map(({ displayValue }) => displayValue)).toEqual([
      ...["Çukurova", "Doğu", "Ege", "İç Anadolu", "Marmara"],
    ]);
    expect(field).toMatchObject({ alphabetical: true, globalSet: t.id });
    expect(field.picklist?.some(({ color }) => color)).toBe(false);
    await t.change(t.id, undefined, { colors: true });
    expect((await t.fieldOf("Leads", "Region")).picklist?.[0]?.color).toBe("blue");
  });

  it("are not deleted while a field uses them, and a deleted field lets go", async () => {
    const t = await shared();
    await expect(t.sets.remove(t.id)).rejects.toMatchObject({
      messageKey: "globalSetInUse",
      messageValues: { uses: expect.stringMatching(/Leads \(Region\)/) },
    });
    await t.patch("Leads", "Region", { globalSet: null });
    await t.patch("Accounts", "Regions", { globalSet: null });
    await t.sets.remove(t.id);
    expect((await t.sets.list()).some(({ id }) => id === t.id)).toBe(false);
    expect(await t.optionsOf("Leads", "Region")).toEqual(["Marmara", "Ege", "İç Anadolu"]);
  });

  it("refuse names that repeat and changes from an old page", async () => {
    const t = await shared();
    const refused = (work: Promise<unknown>, code: string) =>
      expect(work).rejects.toMatchObject({ messageKey: code });
    await refused(t.sets.create({ name: "BÖLGE", values: labels("a") }), "globalSetName");
    await refused(t.sets.create({ name: " ", values: labels("a") }), "globalSetName");
    await refused(t.sets.create({ name: "Boş", values: [] }), "globalSetEmpty");
    await refused(t.sets.create({ name: "İki", values: labels("a", "A") }), "globalSetValues");
    await refused(t.sets.create({ name: "Yok", values: labels("-None-") }), "globalSetValues");
    await expect(
      t.sets.save(t.id, 7, { name: "Bölge", values: labels("x") }),
    ).rejects.toMatchObject({ code: "schema_stale" });
  });
});

describe("a field on a global set", () => {
  it("joins with its own values matched by name, the others chosen", async () => {
    const t = setup();
    const id = await t.sets.create({ name: "Renk", values: labels("Red label", "Green") });
    await addTestFields(t.ctx, "Leads", [
      {
        ...{ ...fieldBase, apiName: "Shade", label: "Shade", dataType: "picklist" },
        picklist: [
          { displayValue: "-None-", storedValue: "-None-" },
          { displayValue: "Red label", storedValue: "red" },
          { displayValue: "Yellow", storedValue: "yellow" },
          { displayValue: "Black", storedValue: "black" },
        ],
        defaultValue: "red",
      },
    ]);
    const red = await t.lead({ Shade: "red" });
    const yellow = await t.lead({ Shade: "yellow" });
    const { id: fieldId } = await t.fieldOf("Leads", "Shade");
    expect(await t.sets.joinImpact("Leads", fieldId, id)).toEqual([
      { value: "yellow", label: "Yellow", records: 1, uses: [] },
    ]);
    await expect(t.patch("Leads", "Shade", { globalSet: id })).rejects.toMatchObject({
      messageKey: "optionInUse",
    });
    await t.patch("Leads", "Shade", { globalSet: id }, { yellow: "Green" });
    expect((await t.records.get("Leads", red.id)).fields.Shade).toBe("Red label");
    expect((await t.records.get("Leads", yellow.id)).fields.Shade).toBe("Green");
    expect(await t.optionsOf("Leads", "Shade")).toEqual(["-None-", "Red label", "Green"]);
    expect((await t.fieldOf("Leads", "Shade")).defaultValue).toBe("Red label");
    // Its own values are not changed any more; off the set they are.
    const own = [{ displayValue: "Green", storedValue: "Green" }];
    await expect(t.patch("Leads", "Shade", { picklist: own })).rejects.toMatchObject({
      messageKey: "globalSetOwnsValues",
    });
    await t.patch("Leads", "Shade", { globalSet: null });
    await t.change(id, (values) => [...values, { label: "Blue" }]);
    expect(await t.optionsOf("Leads", "Shade")).toEqual(["-None-", "Red label", "Green"]);
  });

  it("can be the one a set is made from", async () => {
    const t = setup();
    const lead = await t.lead({ Industry: "ERP" });
    const { id: fieldId } = await t.fieldOf("Leads", "Industry");
    const before = await t.optionsOf("Leads", "Industry");
    const { revision } = await t.records.getModuleProjection("Leads");
    const id = await t.sets.createFromField("Leads", fieldId, revision, { name: "Sektör" });
    expect(await t.optionsOf("Leads", "Industry")).toEqual(before);
    expect(await t.fieldOf("Leads", "Industry")).toMatchObject({ globalSet: id });
    expect((await t.records.get("Leads", lead.id)).fields.Industry).toBe("ERP");
    await t.patch("Accounts", "Industry", { globalSet: id });
    expect((await t.sets.read(id)).usedIn).toHaveLength(2);
  });

  it("creates a field's set in the layout transaction and rolls it back on a rejected layout", async () => {
    const t = setup();
    const lead = await t.lead({ Industry: "ERP" });
    const before = await t.port.readEffective(t.ctx.orgId, "Leads");
    const layout = before.layouts[0];
    if (!layout) throw new Error("Missing layout");
    const field = await t.fieldOf("Leads", "Industry");
    const svc = new CustomizationService(
      t.ctx,
      t.port,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      (module) => t.sets.prepareFieldSets(module),
    );
    const command = {
      type: "layout.save",
      layout,
      create: [],
      patch: [{ fieldId: field.id, properties: {}, setName: "Industry options" }],
      retire: [],
    };
    const expectedRevision = (await t.records.getModuleProjection("Leads")).revision;
    await expect(
      svc.execute(
        "Leads",
        {
          expectedRevision,
          command: {
            ...command,
            layout: { ...layout, sections: [] },
          },
        },
        ["layout.save"],
      ),
    ).rejects.toMatchObject({ code: "validation" });
    expect((await t.sets.list()).some(({ name }) => name === "Industry options")).toBe(false);
    expect(await t.port.readEffective(t.ctx.orgId, "Leads")).toEqual(before);

    const result = await svc.execute("Leads", { expectedRevision, command }, ["layout.save"]);
    const saved = result.savedLayout?.sets?.[0];
    if (!saved) throw new Error("Missing published set");
    expect(await t.fieldOf("Leads", "Industry")).toMatchObject({ globalSet: saved.id });
    expect((await t.records.get("Leads", lead.id)).fields.Industry).toBe("ERP");
    expect((await t.port.readEffective(t.ctx.orgId, "Leads")).revision).toBe(before.revision + 1);
  });

  it("cannot be a stage, a lead status or a text", async () => {
    const t = setup();
    for (const [module, name] of [
      ["Leads", "Lead_Status"],
      ["Leads", "Company"],
      ["Deals", "Stage"],
    ] as const)
      await expect(t.patch(module, name, { globalSet: "Source__s" })).rejects.toMatchObject({
        messageKey: "globalSetField",
      });
    await expect(t.patch("Leads", "Rating", { globalSet: "Nope" })).rejects.toMatchObject({
      messageKey: "globalSetMissing",
    });
  });

  it("follows the countries, unless the organization gave it values of its own", async () => {
    const t = setup();
    await t.patch("Accounts", "Billing_Country", {
      globalSet: null,
      picklist: [{ displayValue: "Türkiye", storedValue: "Turkey" }],
    });
    await t.change("Country__s", (values) => [...values, { label: "Atlantis" }]);
    expect(await t.optionsOf("Leads", "Country")).toContain("Atlantis");
    expect(await t.optionsOf("Accounts", "Shipping_Country")).toContain("Atlantis");
    expect(await t.optionsOf("Accounts", "Billing_Country")).toEqual(["Türkiye"]);
    expect(await setup().optionsOf("Leads", "Country")).not.toContain("Atlantis");
  });
});
