import { describe, expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import type { ValidationError } from "../errors";
import type { RecordInput } from "../records/contract";
import { conversionFits } from "../records/conversion-fit";
import type { RecordFile } from "../records/files";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { SubformRow } from "../records/subform";
import type { OrgContext } from "../tenancy/types";
import { CustomizationService } from "./service";
import { addTestFields, fieldBase, type NewField, retireTestField } from "./test-fields";

const org = (orgId: string, userId = "rep", role: OrgContext["role"] = "admin"): OrgContext => ({
  ...{ orgId, orgName: "F", orgSlug: orgId, userId, role },
});
type Records = ReturnType<typeof createFixtureRecordService>;
const files = (
  apiName: string,
  dataType: "imageupload" | "fileupload",
  maxFiles: number,
  more: Partial<NewField> = {},
) =>
  ({
    ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
    ...{ apiName, label: apiName, dataType, upload: { maxFiles } },
    ...more,
  }) as NewField;
const costs: NewField = {
  ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
  ...{ apiName: "Costs", label: "Costs", dataType: "subform" },
  subform: {
    ...{ type: "standard", maxRows: 5, reorder: true },
    columns: [
      { apiName: "Item", label: "Item", dataType: "text" },
      { apiName: "Receipt", label: "Receipt", dataType: "fileupload", upload: { maxFiles: 1 } },
    ],
  },
};
const every = [files("Photos", "imageupload", 2), files("Papers", "fileupload", 2), costs];

const image = (id: string): RecordFile => ({
  ...{ id, name: `${id}.png`, size: 10, type: "image/png" },
});
const paper = (id: string): RecordFile => ({
  ...{ id, name: `${id}.pdf`, size: 20, type: "application/pdf" },
});
const ids = (...names: string[]) => names.map((id) => ({ id })) as never;
/** What the caller has uploaded. */
const uploaded = (...known: RecordFile[]) => ({
  uploadedFiles: async (asked: readonly string[]) =>
    known.filter((file) => asked.includes(file.id)),
});

async function setup(orgId: string, fields: readonly NewField[] = every) {
  const ctx = org(orgId);
  await addTestFields(ctx, "Accounts", fields);
  const service = createFixtureRecordService(
    ctx,
    uploaded(image("i1"), image("i2"), image("i3"), paper("p1"), paper("p2"), paper("p3")),
  );
  return { ctx, service, stranger: createFixtureRecordService(ctx) };
}
const account = async (service: Records, name: string, more: RecordInput = {}) =>
  (await service.create("Accounts", { Account_Name: name, ...more })).id;
const errorsOf = (work: Promise<unknown>) =>
  work.then(
    () => ({}),
    (error: ValidationError) => error.fieldErrors,
  );

describe("image and file fields", () => {
  it("keep what the server knows about a file, in the order it was given", async () => {
    const { service } = await setup("files-basic");
    const id = await account(service, "One", {
      Photos: [{ id: "i2", name: "forged.exe", size: 1, type: "text/html" }, { id: "i1" }],
      Costs: [{ Item: "Taxi", Receipt: ids("p1") }, { Item: "None" }],
    });
    const { fields } = await service.get("Accounts", id);
    expect(fields.Photos).toEqual([image("i2"), image("i1")]);
    expect(fields.Costs).toMatchObject([{ Item: "Taxi", Receipt: [paper("p1")] }, {}]);
    await service.update("Accounts", id, { Photos: [] });
    expect((await service.get("Accounts", id)).fields.Photos).toBeNull();
  });

  it("refuse unknown files, too many of them and a paper among pictures", async () => {
    const { service, stranger } = await setup("files-refused");
    const refused = (input: RecordInput, by = service) => errorsOf(account(by, "Bad", input));
    const gone = "This file no longer exists. Upload it again.";
    expect(await refused({ Photos: ids("nope") })).toEqual({ Photos: [gone] });
    expect(await refused({ Photos: ids("i1") }, stranger)).toEqual({ Photos: [gone] });
    expect(await refused({ Photos: ids("p1") })).toEqual({
      Photos: ["Choose a JPG, PNG or GIF image."],
    });
    expect(await refused({ Photos: ids("i1", "i2", "i3"), Papers: ids("p1", "p2", "p3") })).toEqual(
      {
        Photos: ["At most 2 files are possible."],
        Papers: ["At most 2 files are possible."],
      },
    );
    expect(
      await refused({ Costs: [{ Item: "a" }, { Item: "b", Receipt: ids("p1", "p2") }] }),
    ).toEqual({ "Costs[1].Receipt": ["At most 1 files are possible."] });
    for (const value of ["i1", [1], [{ name: "x" }]])
      expect(await refused({ Photos: value as never })).toHaveProperty("Photos");
  });

  it("let others keep and reorder the files a record holds, but not take those of another", async () => {
    const { service, stranger } = await setup("files-kept");
    const id = await account(service, "One", {
      Papers: ids("p1", "p2"),
      Costs: [{ Item: "Taxi", Receipt: ids("p3") }],
    });
    const other = await account(service, "Two");
    await stranger.update("Accounts", id, { Papers: ids("p2", "p1") });
    expect((await service.get("Accounts", id)).fields.Papers).toEqual([paper("p2"), paper("p1")]);
    expect(
      await errorsOf(stranger.update("Accounts", other, { Papers: ids("p1") })),
    ).toHaveProperty("Papers");
    const { Costs } = (await stranger.get("Accounts", id)).fields;
    const [row] = Costs as unknown as SubformRow[];
    await stranger.update("Accounts", id, { Costs: [{ ...row, Item: "Bus" } as never] });
    expect((await service.get("Accounts", id)).fields.Costs).toMatchObject([
      { Item: "Bus", Receipt: [paper("p3")] },
    ]);
  });

  it("take no new file while they hold the lowered number or more", async () => {
    const { ctx, service } = await setup("files-lowered");
    const id = await account(service, "One", { Papers: ids("p1", "p2") });
    const { fields, revision } = await service.getModuleProjection("Accounts");
    const fieldId = fields.find((field) => field.apiName === "Papers")?.id ?? "";
    await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      "Accounts",
      {
        expectedRevision: revision,
        command: { type: "field.patch", fieldId, properties: { upload: { maxFiles: 1 } } },
      },
      ["field.patch"],
    );
    const save = (...names: string[]) =>
      errorsOf(service.update("Accounts", id, { Papers: ids(...names) }));
    const full = { Papers: ["At most 1 files are possible."] };
    expect(await save("p1", "p3")).toEqual(full);
    expect(await save("p1", "p2", "p3")).toEqual(full);
    expect(await save("p2", "p1")).toEqual({});
    expect(await save("p2")).toEqual({});
    expect(await save("p2", "p3")).toEqual(full);
    expect(await save("p3")).toEqual({});
    expect((await service.get("Accounts", id)).fields.Papers).toEqual([paper("p3")]);
  });

  it("go along with a clone, a merge and a record that comes back from the bin", async () => {
    const { service, stranger } = await setup("files-copies");
    const id = await account(service, "One", { Papers: ids("p1") });
    const copy = await stranger.create(
      "Accounts",
      { Account_Name: "Copy", Papers: ids("p1") },
      { cloneFrom: id },
    );
    expect(copy.fields.Papers).toEqual([paper("p1")]);
    const twin = await account(service, "Twin", { Papers: ids("p2") });
    await stranger.merge("Accounts", {
      ...{ masterId: id, duplicateIds: [twin], values: {}, sources: { Papers: twin } },
    });
    expect((await service.get("Accounts", id)).fields.Papers).toEqual([paper("p2")]);
    await service.delete("Accounts", [id]);
    const { entries } = await service.recycleBin.list({ module: "Accounts" });
    await service.recycleBin.restore(entries.map((entry) => entry.id));
    expect((await service.get("Accounts", id)).fields.Papers).toEqual([paper("p2")]);
  });

  it("are filtered by being empty and told by name in the timeline", async () => {
    const { service } = await setup("files-found");
    const id = await account(service, "One", { Papers: ids("p1") });
    await account(service, "Two");
    const list = async (more: object) =>
      (await service.list("Accounts", { viewId: "all-accounts", page: 1, perPage: 10, ...more }))
        .records;
    const found = await list({
      filters: { field: "Papers", comparator: "is_not_empty", value: null },
    });
    expect(found.map((record) => record.id)).toEqual([id]);
    expect(await list({ search: "p1.pdf" })).toEqual([]);
    await expect(
      list({ filters: { field: "Papers", comparator: "equal", value: "p1" } }),
    ).rejects.toThrow();
    await expect(service.massUpdate("Accounts", [id], { Papers: null })).rejects.toThrow();
    await service.update("Accounts", id, { Papers: ids("p1", "p2") });
    const { events } = await service.history.list("Accounts", id, { perPage: 20 });
    expect(events.find((event) => event.kind === "fields_updated")?.changes).toMatchObject([
      { apiName: "Papers", oldDisplay: "p1.pdf", newDisplay: "p1.pdf, p2.pdf" },
    ]);
  });

  it("stay hidden from a member who may not see the field", async () => {
    const { ctx, service } = await setup("files-hidden");
    const id = await account(service, "One", { Papers: ids("p1") });
    const data: AccessData = {
      ...{ orgId: ctx.orgId, userId: "rep", version: 1, groupMembers: [], rules: [] },
      fieldRows: [{ module: "Accounts", field: "Papers", access: "hidden" }],
      defaults: [{ module: "Accounts", level: "public_read_write_delete" }],
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "rep", roleId: "r", profileId: "p" }],
    };
    const limited = createFixtureRecordService(ctx, {
      access: async () => buildAccessSnapshot(data),
      ...uploaded(paper("p2")),
    });
    expect((await limited.get("Accounts", id)).fields).not.toHaveProperty("Papers");
    await limited.update("Accounts", id, { Account_Name: "Renamed" });
    await expect(limited.update("Accounts", id, { Papers: ids("p2") })).rejects.toThrow();
    expect((await service.get("Accounts", id)).fields.Papers).toEqual([paper("p1")]);
  });

  it("are not taken out of a hidden field by their id, on any way into a record", async () => {
    // The real form of an id, by which the records that hold a file are found.
    const [p1, p2, p3, fresh] = [1, 2, 3, 4].map(
      (n) => `file-00000000-0000-4000-8000-00000000000${n}`,
    ) as [string, string, string, string];
    const { ctx } = await setup("files-taken");
    const service = createFixtureRecordService(ctx, uploaded(paper(p1), paper(p2), paper(p3)));
    await addTestFields(ctx, "Accounts", [files("Secret", "fileupload", 2)]);
    await addTestFields(ctx, "Leads", [
      files("Secret", "fileupload", 2),
      files("Papers", "fileupload", 2),
    ]);
    const id = await account(service, "One", { Secret: ids(p1), Papers: ids(p2) });
    const other = await account(service, "Two", { Secret: ids(p3) });
    const lead = await service.create("Leads", {
      ...{ Last_Name: "L", Company: "C", Secret: ids(p1) },
    });
    const data: AccessData = {
      ...{ orgId: ctx.orgId, userId: "rep", version: 1, groupMembers: [], rules: [] },
      fieldRows: ["Accounts", "Leads"].map((module) => ({
        ...{ module, field: "Secret", access: "hidden" as const },
      })),
      defaults: ["Accounts", "Leads", "Contacts", "Deals"].map((module) => ({
        ...{ module, level: "public_read_write_delete" as const },
      })),
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "rep", roleId: "r", profileId: "p" }],
    };
    const gone = ["This file no longer exists. Upload it again."];
    // Once as somebody else, once as the one who uploaded the files at first.
    for (const known of [[], [paper(p1), paper(p2), paper(p3), paper(fresh)]]) {
      const limited = createFixtureRecordService(ctx, {
        access: async () => buildAccessSnapshot(data),
        ...uploaded(...known),
      });
      const taken = ids(p1);
      const tries: (() => Promise<unknown>)[] = [
        () => limited.update("Accounts", id, { Papers: taken }),
        () => limited.update("Accounts", id, { Papers: taken }, { seen: { Papers: ids(p2) } }),
        () => limited.update("Accounts", other, { Papers: taken }),
        () => limited.create("Accounts", { Account_Name: "New", Papers: taken }),
        () => limited.create("Accounts", { Account_Name: "New", Papers: taken }, { cloneFrom: id }),
        () =>
          limited.merge("Accounts", {
            ...{ masterId: other, duplicateIds: [id], values: { Papers: taken } },
          }),
        () =>
          limited.convertLead(lead.id, {
            account: { create: { Papers: taken } },
            contact: { create: {} },
          }),
      ];
      for (const [index, attempt] of tries.entries())
        expect([index, await errorsOf(attempt())]).toEqual([index, { Papers: gone }]);
      expect(
        await errorsOf(
          limited.update("Accounts", id, { Costs: [{ Item: "a", Receipt: taken }] as never }),
        ),
      ).toEqual({ "Costs[0].Receipt": gone });
      expect(await limited.ownFile(p1)).toBeUndefined();
      // What they see they may go on using, and what is new too.
      await limited.update("Accounts", id, { Costs: [{ Item: "a", Receipt: ids(p2) }] as never });
      if (known.length) {
        await limited.update("Accounts", id, { Papers: ids(p2, fresh) });
        expect(await limited.ownFile(fresh)).toEqual(paper(fresh));
        await limited.update("Accounts", other, { Papers: ids(fresh) });
      }
    }
    expect((await service.get("Accounts", id)).fields.Secret).toEqual([paper(p1)]);
  });

  it("come along when a lead is converted into a field that takes them", async () => {
    const ctx = org("files-convert");
    await addTestFields(ctx, "Leads", every);
    await addTestFields(ctx, "Accounts", every);
    const service = createFixtureRecordService(ctx, uploaded(paper("p1")));
    const lead = await service.create("Leads", {
      ...{ Last_Name: "L", Company: "C" },
      Papers: ids("p1"),
    });
    const stranger = createFixtureRecordService(ctx);
    expect((await stranger.get("Leads", lead.id)).fields.Papers).toEqual([paper("p1")]);
    const fields = (await service.getModule("Leads")).fields;
    const of = (name: string) => fields.find((field) => field.apiName === name) as never;
    expect(conversionFits(of("Photos"), of("Papers"))).toBe(true);
    expect(conversionFits(of("Papers"), of("Photos"))).toBe(false);
    expect(conversionFits(of("Papers"), of("Costs"))).toBe(false);
  });

  it("follow the administrator's mapping out of a hidden field, as a text does", async () => {
    const { ctx, service } = await setup("files-mapped", [files("Papers", "fileupload", 2)]);
    const text = { ...fieldBase, dataType: "text", maxLength: 50 } as const;
    await addTestFields(ctx, "Accounts", [{ ...text, apiName: "Shown", label: "Shown" }]);
    await addTestFields(ctx, "Leads", [
      files("Secret", "fileupload", 2),
      { ...text, apiName: "Hidden", label: "Hidden" },
    ]);
    const port = fixtureCustomizationPort();
    await new CustomizationService(ctx, port, true).execute(
      "Leads",
      {
        expectedRevision: (await service.getModuleProjection("Leads")).revision,
        command: {
          type: "conversion.patch",
          mapping: { Accounts: { Papers: "Secret", Shown: "Hidden" }, Contacts: {}, Deals: {} },
        },
      },
      ["conversion.patch"],
    );
    const lead = await service.create("Leads", {
      ...{ Last_Name: "L", Company: "C", Secret: ids("p1"), Hidden: "text" },
    });
    const data: AccessData = {
      ...{ orgId: ctx.orgId, userId: "rep", version: 1, groupMembers: [], rules: [] },
      fieldRows: ["Secret", "Hidden"].map((field) => ({
        ...{ module: "Leads", field, access: "hidden" as const },
      })),
      defaults: ["Accounts", "Leads", "Contacts", "Deals"].map((module) => ({
        ...{ module, level: "public_read_write_delete" as const },
      })),
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "rep", roleId: "r", profileId: "p" }],
    };
    const limited = createFixtureRecordService(ctx, {
      access: async () => buildAccessSnapshot(data),
    });
    const seen = (await limited.get("Leads", lead.id)).fields;
    expect(seen).not.toHaveProperty("Secret");
    expect(seen).not.toHaveProperty("Hidden");
    const convert = (create: RecordInput) =>
      limited.convertLead(lead.id, { account: { create }, contact: { create: {} } });
    // The person naming it is refused; the mapping carries both values alike.
    expect(await errorsOf(convert({ Papers: ids("p1") }))).toHaveProperty("Papers");
    const { accountId } = await convert({});
    expect((await limited.get("Accounts", accountId ?? "")).fields).toMatchObject({
      ...{ Papers: [paper("p1")], Shown: "text" },
    });
  });

  it("can be required, and keep their files when the field is deleted", async () => {
    const { ctx, service } = await setup("files-required", [
      files("Papers", "fileupload", 1, { required: true }),
    ]);
    expect(await errorsOf(account(service, "A"))).toHaveProperty("Papers");
    expect(await errorsOf(account(service, "A", { Papers: [] }))).toHaveProperty("Papers");
    const id = await account(service, "A", { Papers: ids("p1") });
    await retireTestField(ctx, "Accounts", "Papers");
    expect((await service.get("Accounts", id)).fields).not.toHaveProperty("Papers");
  });

  it("are refused where their definition cannot work", async () => {
    const refused = (fields: readonly NewField[]) =>
      addTestFields(org(`files-defs-${Math.random()}`), "Accounts", fields).then(
        () => null,
        (error: ValidationError) => error.messageKey,
      );
    expect(await refused([files("A", "imageupload", 10)])).toBeNull();
    expect(await refused([files("A", "imageupload", 11)])).toBe("checkFields");
    expect(await refused([files("A", "fileupload", 6)])).toBe("uploadLimit");
    expect(await refused([files("A", "fileupload", 1, { upload: undefined })])).toBe("uploadLimit");
    expect(await refused([files("A", "fileupload", 1, { massUpdate: true })])).toBe(
      "invalidChange",
    );
    expect(await refused([files("A", "fileupload", 1, { unique: true })])).not.toBeNull();
    const eleven = Array.from({ length: 11 }, (_, n) => files(`F${n}`, "fileupload", 1));
    expect(await refused(eleven)).toBe("fileFieldLimit");
  });
});
