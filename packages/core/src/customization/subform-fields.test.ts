import { describe, expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import { ValidationError } from "../errors";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { RESTRICTED_NAME } from "../records/restricted";
import type { SubformFormat, SubformRow } from "../records/subform";
import type { OrgContext } from "../tenancy/types";
import { CustomizationService } from "./service";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
  retireTestField,
} from "./test-fields";

const org = (orgId: string, userId = "rep", role: OrgContext["role"] = "admin"): OrgContext => ({
  ...{ orgId, orgName: "S", orgSlug: orgId, userId, role },
});
type Records = ReturnType<typeof createFixtureRecordService>;
const standard: SubformFormat = {
  type: "standard",
  maxRows: 4,
  reorder: true,
  title: "Task",
  bulkAdd: "Product",
  columns: [
    { apiName: "Task", label: "Task", dataType: "text", required: true, maxLength: 20 },
    { apiName: "Hours", label: "Hours", dataType: "double", decimalPlaces: 1 },
    { apiName: "Rate", label: "Rate", dataType: "currency" },
    {
      ...{ apiName: "Amount", label: "Amount", dataType: "currency" },
      formula: { expression: `\${Hours} * \${Rate}`, blank: "empty" },
    },
    { apiName: "Kind", label: "Kind", dataType: "picklist", picklist: fieldOptions("dev", "ops") },
    {
      ...{ apiName: "Marks", label: "Marks", dataType: "multiselectpicklist" },
      picklist: fieldOptions("x", "y"),
    },
    { apiName: "Mail", label: "Mail", dataType: "email" },
    { apiName: "Product", label: "Customer", dataType: "lookup", lookup: { module: "Accounts" } },
    { apiName: "Person", label: "Person", dataType: "ownerlookup" },
    { apiName: "Done", label: "Done", dataType: "boolean" },
  ],
};
const fixed: SubformFormat = {
  type: "fixed",
  maxRows: 2,
  reorder: false,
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
};
const list = (apiName: string, subform: SubformFormat, more: Partial<NewField> = {}) =>
  ({
    ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
    ...{ apiName, label: apiName, dataType: "subform", subform },
    ...more,
  }) as NewField;
/** A list whose rows may hold nothing but a link. */
const links = list("Links", {
  ...standard,
  ...{ title: "Text", bulkAdd: undefined },
  columns: [
    { apiName: "Text", label: "Text", dataType: "text" },
    { apiName: "Done", label: "Done", dataType: "boolean" },
    { apiName: "Product", label: "Customer", dataType: "lookup", lookup: { module: "Accounts" } },
  ],
});
const sum = (apiName: string, rollup: NewField["rollup"], dataType: NewField["dataType"]) =>
  ({
    ...{ ...fieldBase, readOnly: true, massUpdate: false },
    ...{ apiName, label: apiName, dataType, rollup },
  }) as NewField;

const account = async (service: Records, name: string, more: RecordInput = {}) =>
  (await service.create("Accounts", { Account_Name: name, ...more })).id;
const rowsOf = async (service: Records, id: string, field = "Work") =>
  ((await service.get("Accounts", id)).fields[field] ?? []) as SubformRow[];
const ref = (id: string) => ({ module: "Accounts", id });

async function setup(orgId: string, ...more: NewField[]) {
  const ctx = org(orgId);
  await addTestFields(ctx, "Accounts", [list("Work", standard), ...more]);
  return { ctx, service: createFixtureRecordService(ctx) };
}
const errorsOf = (work: Promise<unknown>) =>
  work.then(
    () => ({}),
    (error: ValidationError) => error.fieldErrors,
  );

describe("a subform", () => {
  it("keeps its rows with the record, each with an id, and works its formulas out", async () => {
    const { service } = await setup("sub-basic");
    const other = await account(service, "Other");
    const id = await account(service, "One", {
      Work: [
        { Task: "Build", Hours: 2.5, Rate: 100, Marks: [], Mail: "", Product: ref(other) },
        { Task: "", Done: false },
        { Task: "Run", Kind: "ops", Person: "rep", Done: true },
      ],
    });
    const rows = await rowsOf(service, id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      ...{ Task: "Build", Amount: 250, Marks: null, Mail: null, Kind: null },
      Product: { ...ref(other), name: "Other" },
    });
    expect(rows[1]).toMatchObject({ Task: "Run", Amount: null, Person: "rep", Done: true });
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    // What was read can be sent back in another order.
    await service.update("Accounts", id, { Work: [...rows].reverse() });
    expect((await rowsOf(service, id)).map((row) => row.id)).toEqual([rows[1]?.id, rows[0]?.id]);
    await service.update("Accounts", id, { Work: [] });
    expect((await service.get("Accounts", id)).fields.Work).toBeNull();
  });

  it("names the cell of every value it refuses", async () => {
    const { service } = await setup("sub-refused");
    const refused = (Work: unknown) => errorsOf(account(service, "Bad", { Work } as RecordInput));
    expect(
      Object.keys(
        await refused([
          { Task: "Fine", Hours: 1 },
          { Hours: 1, Mail: "no", Kind: "dev" },
          { Task: "x".repeat(21), Hours: "1", Kind: "none", Marks: ["z"], Unknown: 1 },
        ]),
      ).sort(),
    ).toEqual(
      ["[1].Task", "[2].Hours", "[2].Kind", "[2].Marks", "[2].Task", "[2].Unknown"].map(
        (key) => `Work${key}`,
      ),
    );
    expect(await refused([{ Task: "a", Mail: "no" }])).toHaveProperty(["Work[0].Mail"]);
    expect(await refused([{ Task: "a", Product: ref("0") }])).toHaveProperty(["Work[0].Product"]);
    expect(await refused([{ Task: "a", Person: "nobody" }])).toHaveProperty(["Work[0].Person"]);
    for (const value of ["x", {}, ["x"], [null], [[1]]])
      expect(await refused(value)).toHaveProperty("Work");
    const many = Array.from({ length: 5 }, (_, n) => ({ Task: `t${n}` }));
    expect(await refused(many)).toEqual({ Work: ["At most 4 rows are possible."] });
  });

  it("asks a required subform for one row", async () => {
    const { service } = await setup("sub-required", list("Must", standard, { required: true }));
    expect(await errorsOf(account(service, "A"))).toHaveProperty("Must");
    expect(await errorsOf(account(service, "A", { Must: [{ Done: false }] }))).toHaveProperty(
      "Must",
    );
    await account(service, "A", { Must: [{ Task: "One" }] });
  });

  it("has the same rows in every record when they are fixed", async () => {
    const { service } = await setup("sub-fixed", list("Plan", fixed));
    const id = await account(service, "Empty");
    expect(await rowsOf(service, id, "Plan")).toEqual([
      { id: "r1", Quarter: "Q1", Target: null },
      { id: "r2", Quarter: "Q2", Target: null },
    ]);
    await service.update("Accounts", id, { Plan: [{ id: "r2", Quarter: "Q1", Target: 5 }] });
    expect(await rowsOf(service, id, "Plan")).toMatchObject([
      { Quarter: "Q1", Target: null },
      { Quarter: "Q2", Target: 5 },
    ]);
    expect(
      await errorsOf(service.update("Accounts", id, { Plan: [{ Target: 1 }] })),
    ).toHaveProperty("Plan");
  });

  it("adds its rows up in fields that lists can filter and formulas can use", async () => {
    const own = { module: "Accounts", field: "Work", subform: true } as const;
    const { service } = await setup(
      "sub-sums",
      sum("Sum", { ...own, function: "sum", aggregate: "Amount" }, "currency"),
      sum(
        "Dev",
        {
          ...own,
          function: "count",
          criteria: { field: "Kind", comparator: "equal", value: "dev" },
        },
        "integer",
      ),
      {
        ...sum("Double", undefined, "currency"),
        formula: { expression: `\${Sum} * 2`, blank: "zero" },
      },
    );
    const id = await account(service, "One", {
      Work: [
        { Task: "a", Hours: 2, Rate: 10, Kind: "dev" },
        { Task: "b", Hours: 1, Rate: 5, Kind: "ops" },
      ],
    });
    await account(service, "None");
    expect((await service.get("Accounts", id)).fields).toMatchObject({
      ...{ Sum: 25, Dev: 1, Double: 50 },
    });
    const found = await service.list("Accounts", {
      ...{ viewId: "all-accounts", page: 1, perPage: 10 },
      filters: { field: "Sum", comparator: "greater_than", value: 20 },
    });
    expect(found.records.map((row) => row.id)).toEqual([id]);
    await expect(retireTestField(org("sub-sums"), "Accounts", "Work")).rejects.toMatchObject({
      messageKey: "usedByRollup",
    });
  });

  it("keeps a row's link through deleting and restoring the record it names", async () => {
    const { service } = await setup("sub-bin");
    const other = await account(service, "Other");
    const id = await account(service, "One", { Work: [{ Task: "a", Product: ref(other) }] });
    const restore = async () => {
      const { entries } = await service.recycleBin.list({ module: "Accounts" });
      await service.recycleBin.restore(entries.map((entry) => entry.id));
    };
    await service.delete("Accounts", [other]);
    const [row] = await rowsOf(service, id);
    expect(row?.Product).toBeNull();
    await service.update("Accounts", id, { Work: [{ ...row, Task: "b" } as never] });
    await restore();
    expect((await rowsOf(service, id))[0]).toMatchObject({ Task: "b", Product: { name: "Other" } });
    await service.delete("Accounts", [id]);
    await restore();
    expect((await rowsOf(service, id))[0]).toMatchObject({ Task: "b", Product: { name: "Other" } });
  });

  it("keeps a row that holds nothing but a link to a deleted record", async () => {
    const { service } = await setup("sub-bin-alone", links);
    const other = await account(service, "Other");
    const id = await account(service, "One", {
      Links: [{ Product: ref(other) }, { Text: "b" }, { Text: "c" }],
    });
    await service.delete("Accounts", [other]);
    // A form leaves out the row that reads as empty.
    const [lost, second, third] = await rowsOf(service, id, "Links");
    expect(lost).toMatchObject({ Text: null, Product: null });
    const seen = { Links: await rowsOf(service, id, "Links") } as never;
    await service.update("Accounts", id, { Links: [{ ...second, Text: "x" }, third] as never });
    await service.update("Accounts", id, { Links: [second] as never }, { seen });
    expect(await rowsOf(service, id, "Links")).toMatchObject([{ Product: null }, { Text: "x" }]);
    await service.update("Accounts", id, { Links: null });
    const { entries } = await service.recycleBin.list({ module: "Accounts" });
    await service.recycleBin.restore(entries.map((entry) => entry.id));
    expect(await rowsOf(service, id, "Links")).toMatchObject([
      { id: lost?.id, Product: { name: "Other" } },
    ]);
    // A row that can be read is removed by leaving it out.
    await service.update("Accounts", id, { Links: null });
    expect(await rowsOf(service, id, "Links")).toEqual([]);
  });

  it("removes such a row when it is named for it, and when its link is gone for good", async () => {
    const { service } = await setup("sub-bin-named", links);
    const other = await account(service, "Other");
    const Links = [{ Product: ref(other) }, { Text: "b" }] as never;
    const [id, twin] = [
      await account(service, "One", { Links }),
      await account(service, "Two", { Links }),
    ];
    await service.delete("Accounts", [other]);
    const [lost, second] = await rowsOf(service, id, "Links");
    await service.update(
      "Accounts",
      id,
      { Links: [{ id: lost?.id, _delete: null }, second] as never },
      { patchRows: true },
    );
    expect(await rowsOf(service, id, "Links")).toMatchObject([{ Text: "b" }]);
    const { entries } = await service.recycleBin.list({ module: "Accounts" });
    await service.recycleBin.purge(entries.map((entry) => entry.id));
    await service.update("Accounts", twin, {
      Links: (await rowsOf(service, twin, "Links")).slice(1) as never,
    });
    expect(await rowsOf(service, twin, "Links")).toMatchObject([{ Text: "b" }]);
  });

  it("follows a merged record and keeps the rows of the record that stays", async () => {
    const { service } = await setup("sub-merge");
    const [a, b] = [await account(service, "A"), await account(service, "B")];
    const id = await account(service, "One", { Work: [{ Task: "a", Product: ref(b) }] });
    await service.merge("Accounts", { masterId: a, duplicateIds: [b], values: {} });
    expect((await rowsOf(service, id))[0]).toMatchObject({ Product: { id: a, name: "A" } });
    const twin = await account(service, "Two", { Work: [{ Task: "z" }] });
    await service.merge("Accounts", {
      masterId: id,
      duplicateIds: [twin],
      values: {},
      sources: { Work: twin },
    });
    expect(await rowsOf(service, id)).toMatchObject([{ Task: "z" }]);
  });

  it("tells in the timeline which rows changed and none of their values", async () => {
    const { service } = await setup("sub-history");
    const id = await account(service, "One", { Work: [{ Task: "a" }, { Task: "b" }] });
    const [a, b] = await rowsOf(service, id);
    await service.update("Accounts", id, {
      Work: [{ ...b, Hours: 9 } as never, { Task: "c" }],
    });
    await service.update("Accounts", id, { Work: await rowsOf(service, id) });
    const { events } = await service.history.list("Accounts", id, { perPage: 20 });
    const changed = events.filter((event) => event.kind === "fields_updated");
    expect(changed).toHaveLength(1);
    expect(changed[0]?.changes).toEqual([
      {
        ...{ apiName: "Work", label: "Work", dataType: "subform" },
        ...{ old: null, new: null, oldDisplay: null, newDisplay: null },
        rows: [
          { kind: "removed", number: 1, title: "a" },
          { kind: "changed", number: 1, title: "b" },
          { kind: "added", number: 2, title: "c" },
        ],
      },
    ]);
    expect(a?.id).toBeTruthy();
  });

  it("hides the name of a linked record that the reader may not open", async () => {
    const { ctx, service } = await setup("sub-access");
    // Opening a service makes its user a member.
    createFixtureRecordService(org(ctx.orgId, "bob", "member"));
    const secret = await account(service, "Secret");
    const id = await account(service, "Mine", {
      Owner: "bob",
      Work: [{ Task: "a", Product: ref(secret) }, { Task: "b" }],
    });
    const data: AccessData = {
      ...{ orgId: ctx.orgId, userId: "bob", version: 1, fieldRows: [], groupMembers: [] },
      ...{ defaults: [], rules: [] },
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: ["rep", "bob"].map((userId) => ({ userId, roleId: "r", profileId: "p" })),
    };
    const bob = createFixtureRecordService(org(ctx.orgId, "bob", "member"), {
      access: async () => buildAccessSnapshot(data),
    });
    const [first, second] = await rowsOf(bob, id);
    expect(first?.Product).toMatchObject({ name: RESTRICTED_NAME });
    // Sent back in another order, the hidden link stays with its row.
    await bob.update("Accounts", id, { Work: [second as SubformRow, first as SubformRow] });
    expect(await rowsOf(service, id)).toMatchObject([
      { Task: "b" },
      { Task: "a", Product: { id: secret, name: "Secret" } },
    ]);
    const told = JSON.stringify([
      await bob.history.list("Accounts", id, { perPage: 20 }),
      await bob.readAll("Accounts", { fields: ["Work"] }),
    ]);
    expect(told).not.toContain("Secret");
    expect(told).not.toContain(`"${secret}"`);
    // Neither a guess nor a marker of another record gets through.
    const own = await account(bob, "Own");
    for (const Product of [ref(secret), first?.Product])
      expect(
        await errorsOf(bob.update("Accounts", own, { Work: [{ Task: "x", Product }] } as never)),
      ).toHaveProperty(["Work[0].Product"]);
  });

  it("stays out of search and mass update, and leaves with its field", async () => {
    const { ctx, service } = await setup("sub-out");
    const id = await account(service, "One", { Work: [{ Task: "Needle" }] });
    const query = {
      viewId: "all-accounts",
      page: 1,
      perPage: 10,
      search: "needle",
    };
    expect((await service.list("Accounts", query)).records).toEqual([]);
    await expect(service.massUpdate("Accounts", [id], { Work: [{ Task: "x" }] })).rejects.toThrow(
      ValidationError,
    );
    await retireTestField(ctx, "Accounts", "Work");
    expect((await service.get("Accounts", id)).fields).not.toHaveProperty("Work");
  });

  it("is refused where its definition cannot work", async () => {
    const refused = async (module: string, subform: SubformFormat) =>
      addTestFields(org(`sub-defs-${Math.random()}`), module, [list("Work", subform)]).then(
        () => null,
        (error: ValidationError) => error.messageKey,
      );
    const columns = standard.columns;
    const change = (more: Partial<SubformFormat>) => ({ ...standard, ...more });
    expect(await refused("Tasks", standard)).toBe("subformModule");
    expect(await refused("Accounts", change({ columns: [...columns, ...columns] }))).toBe(
      "subformColumnTaken",
    );
    expect(
      await refused(
        "Accounts",
        change({ columns: [{ apiName: "P", label: "P", dataType: "picklist" }] }),
      ),
    ).toBe("subformColumn");
    expect(await refused("Accounts", change({ bulkAdd: "Task" }))).toBe("subformChoice");
    expect(await refused("Accounts", change({ title: "Product" }))).toBe("subformChoice");
    expect(await refused("Accounts", { ...fixed, rows: [] })).toBe("subformRows");
    expect(
      await refused("Accounts", {
        ...standard,
        columns: columns.filter(({ apiName }) => apiName !== "Rate"),
      }),
    ).toBe("formulaField");
  });

  it("copies its rows to a contact when a lead is converted", async () => {
    const ctx = org("sub-convert");
    await addTestFields(ctx, "Leads", [list("Work", standard)]);
    await addTestFields(ctx, "Contacts", [list("Tasks_Done", standard)]);
    const service = createFixtureRecordService(ctx);
    const { revision } = await service.getModuleProjection("Leads");
    const command = {
      type: "conversion.patch",
      mapping: {
        Contacts: { Tasks_Done: "Work" },
      },
    } as const;
    await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      "Leads",
      { expectedRevision: revision, command },
      [command.type],
    );
    const lead = await service.create("Leads", {
      ...{ Last_Name: "Lead", Company: "Co" },
      Work: [{ Task: "a", Hours: 2, Rate: 3 }],
    });
    const { contactId } = await service.convertLead(lead.id, {
      account: { create: { Account_Name: "Co" } },
      contact: { create: { Last_Name: "Lead" } },
    });
    const { fields } = await service.get("Contacts", contactId as string);
    expect(fields.Tasks_Done).toMatchObject([{ Task: "a", Amount: 6 }]);
  });

  it("keeps its type and the types and used options of its columns", async () => {
    const { ctx, service } = await setup("sub-edit");
    const id = await account(service, "One", { Work: [{ Task: "a", Kind: "dev" }] });
    const change = async (subform: SubformFormat) => {
      const { fields, revision } = await service.getModuleProjection("Accounts");
      const command = {
        ...{ type: "field.patch", properties: { subform } },
        fieldId: fields.find((field) => field.apiName === "Work")?.id ?? "",
      } as const;
      return new CustomizationService(ctx, fixtureCustomizationPort(), true)
        .execute("Accounts", { expectedRevision: revision, command }, ["field.patch"])
        .then(
          () => null,
          (error: ValidationError) => error.messageKey,
        );
    };
    const columns = (map: (column: SubformFormat["columns"][number]) => object) => ({
      ...standard,
      columns: standard.columns.map((column) => ({ ...column, ...map(column) })),
    });
    expect(await change(fixed)).toBe("subformType");
    expect(
      await change(
        columns((column) =>
          column.apiName === "Mail" ? { dataType: "text" } : {},
        ) as SubformFormat,
      ),
    ).toBe("subformColumnType");
    expect(
      await change(
        columns((column) =>
          column.apiName === "Kind" ? { picklist: fieldOptions("ops") } : {},
        ) as SubformFormat,
      ),
    ).toBe("optionInUse");
    // A column can go, and the record can be saved without it.
    const columnsLeft = standard.columns.filter(({ apiName }) => apiName !== "Kind");
    expect(await change({ ...standard, columns: columnsLeft })).toBeNull();
    const [row] = await rowsOf(service, id);
    expect(row).not.toHaveProperty("Kind");
    // The rows still hold what the column was told, so another cannot take its name.
    const again = { apiName: "kind", label: "Kind", dataType: "integer" } as const;
    expect(await change({ ...standard, columns: [...columnsLeft, again], removed: [] })).toBe(
      "subformColumnTaken",
    );
    await service.delete("Accounts", [id]);
    const { entries } = await service.recycleBin.list({ module: "Accounts" });
    expect(await errorsOf(service.recycleBin.restore(entries.map((entry) => entry.id)))).toEqual(
      {},
    );
    expect(await errorsOf(service.update("Accounts", id, { Work: [row as SubformRow] }))).toEqual(
      {},
    );
  });
});
