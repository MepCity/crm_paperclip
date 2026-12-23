// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a formula names its fields this way
import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { FieldDefinition } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";
import { addTestFields, fieldBase, type NewField, retireTestField } from "./test-fields";

const org = (orgId: string): OrgContext => ({
  ...{ orgId, orgName: "F", orgSlug: orgId, userId: "rep", role: "admin" },
});
const formula = (
  apiName: string,
  expression: string,
  dataType: FieldDefinition["dataType"] = "double",
  more: Partial<NonNullable<FieldDefinition["formula"]>> = {},
): NewField =>
  ({
    ...{ ...fieldBase, readOnly: true, massUpdate: false, apiName, label: apiName, dataType },
    formula: { expression, blank: "empty", ...more },
  }) as NewField;
const plain = (apiName: string, dataType: "double" | "text" | "currency"): NewField => ({
  ...{ ...fieldBase, apiName, label: apiName, dataType },
});
const base = [plain("Width", "double"), plain("Height", "double")];
const customize = async (ctx: OrgContext, command: CustomizationCommand) =>
  new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    "Leads",
    {
      expectedRevision: (await createFixtureRecordService(ctx).getModuleProjection("Leads"))
        .revision,
      command,
    },
    [command.type],
  );
const idOf = async (ctx: OrgContext, apiName: string) =>
  (await createFixtureRecordService(ctx).getModuleProjection("Leads")).fields.find(
    (field) => field.apiName === apiName,
  )?.id ?? "";
const setExpression = async (ctx: OrgContext, apiName: string, expression: string) =>
  customize(ctx, {
    type: "field.patch",
    fieldId: await idOf(ctx, apiName),
    properties: { formula: { expression, blank: "empty" } },
  });
const lead = (more = {}) => ({ Last_Name: "Yılmaz", Company: "Mep", ...more });

describe("a formula field", () => {
  it("fits after every write, a changed formula and a restore", async () => {
    const ctx = org("formula-writes");
    const service = createFixtureRecordService(ctx);
    const old = await service.create("Leads", lead());
    await addTestFields(ctx, "Leads", [
      ...base,
      formula("Area", "${Width} * ${Leads.Height}"),
      formula("Twice", "${Area} * 2"),
    ]);
    expect((await service.get("Leads", old.id)).fields.Area).toBeNull();
    const made = await service.create("Leads", lead({ Width: 2, Height: 3 }));
    expect(made.fields).toMatchObject({ Area: 6, Twice: 12 });
    const updated = await service.update("Leads", made.id, { Width: 5 });
    expect(updated.fields).toMatchObject({ Area: 15, Twice: 30 });
    await service.massUpdate("Leads", [made.id, old.id], { Height: 4 });
    expect((await service.get("Leads", made.id)).fields.Twice).toBe(40);
    await service.delete("Leads", [made.id]);
    const [entry] = (await service.recycleBin.list({ module: "Leads" })).entries;
    await service.recycleBin.restore([entry?.id ?? ""]);
    expect((await service.get("Leads", made.id)).fields.Twice).toBe(40);
    await setExpression(ctx, "Area", "${Width} + ${Height}");
    expect((await service.get("Leads", made.id)).fields).toMatchObject({ Area: 9, Twice: 18 });
    const merged = await service.merge("Leads", {
      ...{ masterId: made.id, duplicateIds: [old.id], values: { Width: 6 } },
    });
    expect(merged.fields).toMatchObject({ Area: 10, Twice: 20 });
  });

  it("filters, sorts and is refused as an entry", async () => {
    const ctx = org("formula-list");
    await addTestFields(ctx, "Leads", [...base, formula("Area", "${Width} * ${Height}")]);
    const service = createFixtureRecordService(ctx);
    for (const [Width, Height] of [
      [5, 5],
      [1, 30],
      [2, 2],
    ])
      await service.create("Leads", lead({ Width, Height }));
    const found = await service.list("Leads", {
      ...{ viewId: "all-leads", page: 1, perPage: 10, fields: ["Area"] },
      filters: { field: "Area", comparator: "greater_than", value: 4 },
      sort: { field: "Area", order: "desc" },
    });
    expect(found.records.map((record) => record.fields.Area)).toEqual([30, 25]);
    await expect(service.create("Leads", lead({ Area: 1 }))).rejects.toThrow();
    await expect(
      service.update("Leads", found.records[0]?.id ?? "", { Area: 1 }),
    ).rejects.toThrow();
  });

  it("tells a member nothing about a field or a record they may not see", async () => {
    const ctx = org("formula-hidden");
    await addTestFields(ctx, "Leads", [
      ...base,
      formula("Area", "${Width} * ${Height}"),
      formula("Twice", "${Area} * 2"),
      formula("Half", "${Height} / 2"),
    ]);
    const { id } = await createFixtureRecordService(ctx).create(
      "Leads",
      lead({ Width: 2, Height: 3 }),
    );
    const snapshot = buildAccessSnapshot({
      ...{ orgId: ctx.orgId, userId: ctx.userId, version: 1, groupMembers: [], rules: [] },
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      fieldRows: [{ module: "Leads", field: "Width", access: "hidden" }],
      roles: [{ id: "r", name: "Sales", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: ctx.userId, roleId: "r", profileId: "p" }],
      defaults: [{ module: "Leads", level: "public_read_write_delete" }],
    });
    const limited = createFixtureRecordService(ctx, { access: async () => snapshot });
    const names = (await limited.getModule("Leads")).fields.map((field) => field.apiName);
    expect(names).toContain("Half");
    for (const name of ["Width", "Area", "Twice"]) expect(names).not.toContain(name);
    for (const { fields } of [
      await limited.get("Leads", id),
      await limited.update("Leads", id, { Height: 4 }),
    ]) {
      expect(fields.Half).toBe(fields.Height === 4 ? 2 : 1.5);
      for (const name of ["Width", "Area", "Twice"]) expect(fields).not.toHaveProperty(name);
    }
    const query = { viewId: "all-leads", page: 1, perPage: 10 } as const;
    await expect(
      limited.list("Leads", { ...query, sort: { field: "Twice", order: "asc" } }),
    ).rejects.toMatchObject({ code: "field_forbidden" });
    await expect(
      limited.list("Leads", {
        ...query,
        filters: { field: "Area", comparator: "equal", value: 6 },
      }),
    ).rejects.toMatchObject({ code: "field_forbidden" });
  });

  it("refuses circles, unknown fields and the deletion of a field it uses", async () => {
    const ctx = org("formula-refusals");
    await addTestFields(ctx, "Leads", [
      ...base,
      formula("Area", "${Width} * ${Height}"),
      formula("Twice", "${Area} * 2"),
    ]);
    await expect(setExpression(ctx, "Area", "${Twice} / 2")).rejects.toThrow("its own result");
    await expect(setExpression(ctx, "Area", "${Area} + 1")).rejects.toThrow("its own result");
    await expect(setExpression(ctx, "Area", "${Nope}")).rejects.toThrow('"Nope"');
    await expect(setExpression(ctx, "Area", "'text'")).rejects.toThrow("return type");
    await expect(retireTestField(ctx, "Leads", "Width")).rejects.toThrow('formula of "Area"');
    await expect(retireTestField(ctx, "Leads", "Area")).rejects.toThrow('formula of "Twice"');
    await retireTestField(ctx, "Leads", "Twice");
    await retireTestField(ctx, "Leads", "Area");
    await retireTestField(ctx, "Leads", "Width");
    for (const wrong of [{ required: true }, { readOnly: false }, { unique: true }])
      await expect(
        addTestFields(ctx, "Leads", [{ ...formula("Bad", "1"), ...wrong }]),
      ).rejects.toThrow();
    const clock = (name: string) => formula(name, "Now()", "datetime", { autoRefresh: true });
    await addTestFields(ctx, "Leads", [clock("One"), clock("Two")]);
    await expect(addTestFields(ctx, "Leads", [clock("Three")])).rejects.toThrow("At most 2");
  });

  it("can decide a validation rule and never a layout rule", async () => {
    const ctx = org("formula-rules");
    await addTestFields(ctx, "Leads", [...base, formula("Area", "${Width} * ${Height}")]);
    const [area, width] = [await idOf(ctx, "Area"), await idOf(ctx, "Width")];
    const criteria = { field: area, comparator: "greater_than" as const, value: 10 };
    await customize(ctx, {
      type: "validationRule.save",
      rule: {
        field: width,
        criteria,
        message: "Too big",
        executesOn: "create_edit",
        active: true,
      },
    } as CustomizationCommand);
    const service = createFixtureRecordService(ctx);
    const { id } = await service.create("Leads", lead({ Width: 2, Height: 3 }));
    await expect(service.update("Leads", id, { Width: 9 })).rejects.toThrow("Too big");
    await expect(
      customize(ctx, {
        type: "layoutRule.save",
        rule: {
          ...{ name: "R", description: "", primaryField: area, active: true },
          conditions: [{ criteria, showFields: [width], showSections: [], requireFields: [] }],
        },
      } as CustomizationCommand),
    ).rejects.toThrow();
  });
});
