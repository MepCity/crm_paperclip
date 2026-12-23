import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import { CustomizationService } from "./service";
import { addTestFields, retireTestField } from "./test-fields";

const ctx: OrgContext = {
  orgId: "added-fields-search",
  orgName: "Search",
  orgSlug: "search",
  userId: "rep",
  role: "admin",
};
const hiding = (...fields: string[]) =>
  buildAccessSnapshot({
    orgId: ctx.orgId,
    userId: ctx.userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: fields.map((field) => ({ module: "Leads", field, access: "hidden" as const })),
    roles: [{ id: "r", name: "Sales", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId: ctx.userId, roleId: "r", profileId: "p" }],
    groupMembers: [],
    defaults: [{ module: "Leads", level: "public_read_write_delete" }],
    rules: [],
  });

describe("searching the fields an organization added", () => {
  it("finds a record by them, but never by one the viewer may not see", async () => {
    await addTestFields(ctx, "Leads");
    const open = createFixtureRecordService(ctx);
    const { id } = await open.create("Leads", {
      Last_Name: "Yılmaz",
      Company: "Mep",
      Owner: ctx.userId,
      Note: "SECRET-7",
    });
    const found = async (service: ReturnType<typeof createFixtureRecordService>, search: string) =>
      (await service.list("Leads", { viewId: "all-leads", page: 1, perPage: 10, search })).records
        .length;
    const limited = createFixtureRecordService(ctx, { access: async () => hiding("Note") });
    expect(await found(open, "secret-7")).toBe(1);
    expect(await found(limited, "secret-7")).toBe(0);
    expect((await limited.getModule("Leads")).fields.map((field) => field.apiName)).not.toContain(
      "Note",
    );
    expect((await limited.get("Leads", id)).fields).not.toHaveProperty("Note");
  });
});

describe("refusing a change of a definition", () => {
  const org = { ...ctx, orgId: "added-fields-refusals" };
  const service = createFixtureRecordService(org);
  const patch = async (apiName: string, properties: object) => {
    const { fields, revision } = await service.getModuleProjection("Leads");
    const fieldId = fields.find((field) => field.apiName === apiName)?.id ?? "";
    await new CustomizationService(org, fixtureCustomizationPort(), true).execute(
      "Leads",
      { expectedRevision: revision, command: { type: "field.patch", fieldId, properties } },
      ["field.patch"],
    );
  };

  it("names the reason by a key the web layer translates", async () => {
    await addTestFields(org, "Leads");
    for (const Last_Name of ["One", "Two"])
      await service.create("Leads", {
        Last_Name,
        Company: "Mep",
        Owner: org.userId,
        Line: "+90 212 000 00 00",
        Choice: "a",
      });
    const refused = (messageKey: string, messageValues?: object) => ({
      code: "validation",
      messageKey,
      ...(messageValues ? { messageValues } : {}),
    });
    // Repeated values are a reason, not a stale page that a refresh would cure.
    await expect(patch("Line", { unique: true })).rejects.toMatchObject(refused("storedRepeated"));
    await expect(
      patch("Choice", { picklist: [{ displayValue: "b", storedValue: "b" }] }),
    ).rejects.toMatchObject(refused("optionInUse", { option: "a" }));
    await expect(patch("Choice", { picklist: [] })).rejects.toMatchObject({ code: "validation" });
    await service.createView("Leads", {
      name: "By line",
      columns: ["Line"],
      criteria: { field: "Line", comparator: "contains", value: "212" },
      sort: null,
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    await expect(retireTestField(org, "Leads", "Line")).rejects.toMatchObject(
      refused("usedByViews", { views: "By line" }),
    );
    await service.locking.configure("Leads", {
      manual: false,
      automatic: true,
      rules: [{ name: "Chosen", criteria: { field: "Choice", comparator: "equal", value: "a" } }],
      exemptProfiles: [],
      restrictedActions: ["edit"],
      editableFields: ["Line"],
    });
    await expect(retireTestField(org, "Leads", "Choice")).rejects.toMatchObject(
      refused("usedByLocking"),
    );
    await expect(
      service.createView("Leads", {
        name: "by LINE",
        columns: [],
        criteria: null,
        sort: null,
        sharing: { access: "selected", userIds: [], roleIds: [] },
      }),
    ).rejects.toMatchObject({
      fieldErrorTexts: {
        name: [{ key: "viewNameTaken" }],
        columns: [{ key: "viewColumnsMissing" }],
        sharing: [{ key: "viewSharingMissing" }],
      },
    });
  });
});

describe("naming an added field", () => {
  const org = { ...ctx, orgId: "added-fields-names" };
  const service = createFixtureRecordService(org);
  const add = async (apiName: string, more: object = {}) => {
    const { revision } = await service.getModuleProjection("Leads");
    const field = {
      apiName,
      label: apiName,
      ...more,
      required: false,
      readOnly: false,
      unique: false,
      massUpdate: true,
      views: { view: true, create: true, edit: true, quickCreate: true },
    };
    await new CustomizationService(org, fixtureCustomizationPort(), true).execute(
      "Leads",
      {
        expectedRevision: revision,
        command: { type: "field.create", field: { dataType: "text", ...field } },
      },
      ["field.create"],
    );
  };

  it("refuses a name every stored record would already answer to", async () => {
    await service.create("Leads", { Last_Name: "Plain", Company: "Mep", Owner: org.userId });
    for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty"])
      await expect(add(name)).rejects.toMatchObject({ code: "validation" });
    const search = await service.search({ text: "object", modules: ["Leads"] });
    expect(search.flatMap((group) => group.records)).toEqual([]);
    await add("Constructor");
    expect((await service.getModule("Leads")).fields.map((field) => field.apiName)).toContain(
      "Constructor",
    );
  });

  it("keeps a typed label and option within what the field dialog lets anyone type", async () => {
    const options = (displayValue: string) => ({
      dataType: "picklist",
      picklist: [{ displayValue, storedValue: displayValue }],
    });
    await expect(add("Wide_Label", { label: "L".repeat(101) })).rejects.toMatchObject({
      code: "validation",
    });
    await expect(add("Wide_Option", options("O".repeat(121)))).rejects.toMatchObject({
      code: "validation",
    });
    await expect(add("A".repeat(121))).rejects.toMatchObject({ code: "validation" });
    await add("Fitting_Label", { label: "L".repeat(100) });
    await add("Fitting_Option", options("O".repeat(120)));
    const names = (await service.getModule("Leads")).fields.map((field) => field.apiName);
    expect(names).toEqual(expect.arrayContaining(["Fitting_Label", "Fitting_Option"]));
    expect(names).not.toContain("Wide_Label");
  });
});
