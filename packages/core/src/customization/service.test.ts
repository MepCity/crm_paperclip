import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ConflictError, ForbiddenError, SchemaStaleError, ValidationError } from "../errors";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureMetadataBaselines } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import {
  type CustomizationCommand,
  customizationCommandSchema,
  type LayoutSaveCommand,
} from "./commands";
import { InMemorySchemaCoordinator, schemaRevision } from "./coordinator";
import { fieldSections, withFieldPlaced } from "./layout-placement";
import { InMemoryCustomizationAdapter } from "./memory";
import { layoutSchema } from "./schema";
import { CustomizationService } from "./service";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing test value");
  return value;
}

const scalarField = {
  apiName: "Custom_Note",
  label: "Custom note",
  dataType: "text" as const,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: true },
};
const allCommands = customizationCommandSchema.options.map((schema) => schema.shape.type.value);
function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "test",
    orgName: "Test",
    userId: "admin",
    role: "admin",
  };
  const metadata = new InMemoryCustomizationAdapter(fixtureMetadataBaselines());
  const coordinator = new InMemorySchemaCoordinator(metadata);
  const records = createFixtureRecordService(ctx, { schema: coordinator });
  const service = new CustomizationService(
    ctx,
    metadata,
    true,
    () => new Date("2026-01-01T00:00:00.000Z"),
  );
  const read = () => metadata.readEffectiveSync(ctx.orgId, "Leads");
  const revision = () => schemaRevision(read());
  const execute = (command: CustomizationCommand) =>
    service.execute("Leads", { expectedRevision: revision(), command }, allCommands);
  const audit = () => metadata.auditEntries(ctx.orgId, "Leads");
  return { ctx, metadata, records, service, read, revision, execute, audit };
}

it("rejects a new section whose visible name matches a translated section", async () => {
  const t = setup();
  const service = new CustomizationService(
    t.ctx,
    t.metadata,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    async () => [
      (name) => (name === "Account Information" ? "Firma Bilgileri" : name).toLocaleLowerCase("tr"),
    ],
  );
  const current = t.metadata.readEffectiveSync(t.ctx.orgId, "Accounts");
  const layout = required(current.layouts[0]);
  const extra = {
    id: "extra",
    label: "  FİRMA BİLGİLERİ  ",
    columnCount: 1,
    columns: [[]],
    fields: [],
  };
  const save = (label: string) =>
    service.execute(
      "Accounts",
      {
        expectedRevision: schemaRevision(current),
        command: {
          type: "layout.save",
          layout: { ...layout, sections: [...layout.sections, { ...extra, label }] },
          create: [],
          patch: [],
          retire: [],
        },
      },
      allCommands,
    );
  await expect(save(extra.label)).rejects.toMatchObject({
    messageKey: "sectionNameTaken",
    fieldErrors: { extra: ["This section already exists. Use section."] },
  });
  await expect(save("Ek Bilgiler")).resolves.toMatchObject({
    savedLayout: {
      layout: { sections: expect.arrayContaining([expect.objectContaining({ id: "extra" })]) },
    },
  });
  expect((await t.records.getModule("Accounts")).layout).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "extra", label: "Ek Bilgiler" })]),
  );
});

describe("admin customization commands", () => {
  it("denies members and disabled or uncoordinated services before decoding", async () => {
    const t = setup();
    for (const service of [
      new CustomizationService({ ...t.ctx, role: "member" }, t.metadata, true),
      new CustomizationService(t.ctx, t.metadata, false),
      new CustomizationService(
        t.ctx,
        new InMemoryCustomizationAdapter(fixtureMetadataBaselines()),
        true,
      ),
    ]) {
      expect(service.capabilities("Leads").fields).toBe(false);
      await expect(service.execute("Leads", {}, allCommands)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
    expect(t.audit()).toEqual([]);
    expect(t.read().revision).toBe(0);
  });

  it("does not require a value that the system gives, which would stop every new record", async () => {
    const t = setup();
    const patch = (apiName: string) =>
      t.execute({
        type: "field.patch",
        fieldId: required(t.read().fields.find((field) => field.apiName === apiName)).id,
        properties: { required: true },
      });
    for (const name of ["id", "Created_Time", "Full_Name", "Created_By"])
      await expect(patch(name), name).rejects.toBeInstanceOf(ValidationError);
    await patch("City");
    expect(t.read().fields.find(({ apiName }) => apiName === "City")?.required).toBe(true);
  });

  it("publishes once with one value-free audit and keeps tenant projections separate", async () => {
    const t = setup();
    const other = { ...t.ctx, orgId: randomUUID() };
    const beforeOther = t.metadata.readEffectiveSync(other.orgId, "Leads");
    const result = await t.execute({ type: "field.create", field: scalarField });
    expect(result.revision).toBe(t.revision());
    expect(t.read().revision).toBe(1);
    expect(t.audit()).toEqual([
      {
        actorId: "admin",
        operation: "field.create",
        targetIds: [expect.any(String)],
        timestamp: "2026-01-01T00:00:00.000Z",
        revision: 1,
      },
    ]);
    expect(t.metadata.readEffectiveSync(other.orgId, "Leads")).toEqual(beforeOther);
    expect((await t.records.getModuleProjection("Leads")).revision).toBe(result.revision);
    expect(
      (await t.records.getModuleProjection("Leads")).fields.some(
        (field) => field.apiName === "Custom_Note",
      ),
    ).toBe(true);
    expect(Object.isFrozen(t.audit()[0])).toBe(true);
  });

  it("publishes a batch of fields and their layout together in one revision", async () => {
    const t = setup();
    const before = t.read();
    const fields = [
      { field: scalarField },
      { field: { ...scalarField, apiName: "Another_Note", label: "Another note" } },
    ] as const;
    const layout = fields.reduce(
      (layout, { field }) => withFieldPlaced(layout, field.apiName),
      required(before.layouts[0]),
    );
    const command = {
      type: "fields.create" as const,
      fields: [...fields],
      layout: layoutSchema.parse(layout),
    };
    await expect(
      t.execute({
        ...command,
        fields: [fields[0], { field: { ...fields[1].field, apiName: scalarField.apiName } }],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(t.read()).toEqual(before);
    expect(t.audit()).toEqual([]);

    await t.execute(command);
    const after = t.read();
    const ids = after.fields
      .filter(({ apiName }) => fields.some(({ field }) => field.apiName === apiName))
      .map(({ id }) => id);
    expect(ids).toHaveLength(2);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.layouts[0]?.sections.flatMap(({ fields }) => fields)).toEqual(
      expect.arrayContaining(ids),
    );
    expect(t.audit()).toEqual([expect.objectContaining({ operation: "fields.create" })]);
  });

  it("rejects stale commands without audit or metadata side effects", async () => {
    const t = setup();
    const token = t.revision();
    await t.execute({ type: "field.create", field: scalarField });
    const before = t.read();
    await expect(
      t.service.execute(
        "Leads",
        {
          expectedRevision: token,
          command: { type: "module.patch", properties: { pluralLabel: "Changed" } },
        },
        allCommands,
      ),
    ).rejects.toMatchObject({ code: "schema_stale", revision: t.revision() });
    expect(t.read()).toEqual(before);
    expect(t.audit()).toHaveLength(1);
  });

  it.each([
    { type: "field.create", field: { ...scalarField, dataType: "formula" } },
    { type: "field.create", field: { ...scalarField, lookup: { module: "Leads" } } },
    { type: "field.patch", fieldId: "missing", properties: { dataType: "text" } },
    { type: "field.patch", fieldId: "missing", properties: {} },
    {
      type: "field.patch",
      fieldId: "missing",
      properties: { views: { ...scalarField.views, extra: true } },
    },
    { type: "unknown" },
  ])("rejects unsupported payload %# with no publication", async (command) => {
    const t = setup();
    await expect(
      t.service.execute("Leads", { expectedRevision: t.revision(), command }, allCommands),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(t.read().revision).toBe(0);
    expect(t.audit()).toEqual([]);
  });

  it("rejects body organization keys and wrong route commands", async () => {
    const t = setup();
    const input = {
      expectedRevision: t.revision(),
      command: { type: "field.create", field: scalarField },
    };
    await expect(
      t.service.execute("Leads", { ...input, orgId: "other" }, allCommands),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(t.service.execute("Leads", input, ["module.patch"])).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("renames a module, and refuses an empty, long or taken name", async () => {
    const t = setup();
    await t.execute({ type: "module.patch", properties: { pluralLabel: " Prospects " } });
    expect(t.read().pluralLabel).toBe("Prospects");
    for (const pluralLabel of ["  ", "x".repeat(51)])
      await expect(
        t.execute({ type: "module.patch", properties: { pluralLabel } }),
      ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      t.service.execute(
        "Contacts",
        {
          expectedRevision: t.metadata.revision(t.ctx.orgId, "Contacts"),
          command: { type: "module.patch", properties: { pluralLabel: "PROSPECTS" } },
        },
        allCommands,
      ),
    ).rejects.toMatchObject({ fieldErrors: { customization: ["Leads has this name."] } });
  });

  it("shows a new field in the first section for a caller without the layout", async () => {
    const t = setup();
    await t.execute({ type: "field.create", field: scalarField, placed: true });
    const id = required(t.read().fields.find((f) => f.apiName === scalarField.apiName)).id;
    const layout = required(t.read().layouts[0]);
    const section = required(fieldSections(layout)[0]);
    expect(section.fields).toContain(id);
    expect(section.columns.flat().filter((value) => value === id)).toHaveLength(1);
  });

  it("rejects invalid field/layout/default references and unreachable required fields", async () => {
    const t = setup();
    const layout = layoutSchema.parse(t.read().layouts[0]);
    const before = t.read();
    for (const command of [
      { type: "field.patch", fieldId: "missing", properties: { label: "Label" } },
      { type: "module.patch", properties: { defaultLayoutId: "missing" } },
      { type: "layout.patch", layout: { ...layout, id: "new-layout" } },
      { type: "layout.patch", layout: { ...layout, sections: [] } },
      { type: "field.create", field: { ...scalarField, required: true } },
    ] as CustomizationCommand[]) {
      await expect(t.execute(command)).rejects.toBeInstanceOf(ValidationError);
      expect(t.read()).toEqual(before);
      expect(t.audit()).toEqual([]);
    }
  });

  it("keeps the business card of a layout, and drops deleted fields from it", async () => {
    const t = setup();
    const layoutId = required(t.read().layouts[0]).id;
    const builtIn = (await t.records.getModule("Leads")).businessCardFields;
    await t.execute({ type: "field.create", field: scalarField });
    const custom = required(t.read().fields.find((field) => field.label === "Custom note")).id;
    const card = { layoutId, shown: true, fields: ["field:Email", custom] };
    await t.execute({ type: "businessCard.save", card });
    expect(await t.records.getModule("Leads")).toMatchObject({
      businessCardFields: ["Email", "Custom_Note"],
      businessCard: { shown: true },
    });
    expect(t.read().inheritsBaselineLayouts).toBe(true);
    await t.execute({ type: "field.retire", fieldId: custom });
    expect((await t.records.getModule("Leads")).businessCardFields).toEqual(["Email"]);
    await t.execute({ type: "businessCard.save", card: { layoutId, shown: false, fields: [] } });
    expect(await t.records.getModule("Leads")).toMatchObject({
      businessCardFields: [],
      businessCard: { shown: false },
    });
    expect(builtIn.length).toBeGreaterThan(0);

    const before = t.read();
    const six = ["Email", "Phone", "Owner", "Company", "Mobile", "Website"];
    for (const refused of [
      { ...card, layoutId: "other", fields: [] },
      { ...card, fields: ["missing"] },
      { ...card, fields: [custom] },
      { ...card, fields: ["field:Email", "field:Email"] },
      { ...card, fields: ["field:Record_Image"] },
      { ...card, fields: six.map((name) => `field:${name}`) },
    ])
      await expect(t.execute({ type: "businessCard.save", card: refused })).rejects.toBeInstanceOf(
        ValidationError,
      );
    expect(t.read()).toEqual(before);
  });

  it("requires a field only from the next save on, not of the records that already exist", async () => {
    const t = setup();
    const layout = layoutSchema.parse(t.read().layouts[0]);
    required(layout.sections[0]).fields.push(scalarField.apiName);
    required(required(layout.sections[0]).columns[0]).push(scalarField.apiName);
    await t.execute({ type: "field.create", field: { ...scalarField, required: true }, layout });
    const lead = { Last_Name: "Synthetic", Company: "Example" };
    await expect(t.records.create("Leads", lead)).rejects.toMatchObject({
      fieldErrors: { Custom_Note: ["This field is required."] },
    });
    const [existing] = (await t.records.readAll("Leads", { fields: ["Last_Name"] })) ?? [];
    const id = required(existing).id;
    await t.records.update("Leads", id, { Last_Name: "Changed" });
    await expect(t.records.update("Leads", id, { Custom_Note: null })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("publishes a required field and its generated placement in one snapshot when records are compatible", async () => {
    const ctx: OrgContext = {
      orgId: randomUUID(),
      orgSlug: "empty",
      orgName: "Empty",
      userId: "admin",
      role: "admin",
    };
    const metadata = new InMemoryCustomizationAdapter(fixtureMetadataBaselines());
    const coordinator = new InMemorySchemaCoordinator(metadata);
    coordinator.register(ctx.orgId, "Leads", {
      records: () => [],
      dependencies: () => ({ complete: true, fieldIds: [] }),
    });
    const service = new CustomizationService(ctx, metadata, true);
    const before = coordinator.read(ctx.orgId, "Leads");
    const layout = layoutSchema.parse(before.layouts[0]);
    required(layout.sections[0]).fields.push(scalarField.apiName);
    required(required(layout.sections[0]).columns[0]).push(scalarField.apiName);
    await service.execute(
      "Leads",
      {
        expectedRevision: schemaRevision(before),
        command: { type: "field.create", field: { ...scalarField, required: true }, layout },
      },
      ["field.create"],
    );
    const after = coordinator.read(ctx.orgId, "Leads");
    const field = required(after.fields.find((value) => value.apiName === scalarField.apiName));
    expect(after.revision).toBe(1);
    expect(after.layouts[0]?.sections[0]?.columns[0]).toContain(field.id);
    expect(after.layouts[0]?.sections[0]?.columns[0]).not.toContain(scalarField.apiName);
    expect(metadata.auditEntries(ctx.orgId, "Leads")).toHaveLength(1);
  });

  it("refuses to delete a field that something names, and says what", async () => {
    const t = setup();
    await t.execute({ type: "field.create", field: scalarField });
    const field = required(t.read().fields.find(({ apiName }) => apiName === "Custom_Note"));
    const uses = [
      { kind: "report", name: "North" },
      { kind: "threshold", name: "", module: "Leads" },
    ];
    const service = new CustomizationService(
      ...([t.ctx, t.metadata, true, undefined, undefined, undefined] as const),
      async (module, fieldId) => (module === "Leads" && fieldId === field.id ? uses : []),
    );
    const retire = { type: "field.retire", fieldId: field.id } as const;
    await expect(
      service.execute("Leads", { expectedRevision: t.revision(), command: retire }, allCommands),
    ).rejects.toMatchObject({
      messageKey: "fieldInUse",
      messageValues: { uses: "North, Leads" },
      fieldErrors: { Custom_Note: ['Used by report "North", threshold "Leads".'] },
    });
    expect(t.read().fields.find(({ id }) => id === field.id)?.lifecycle).toBe("active");
    expect(await service.fieldUses("Leads", field.id)).toEqual(uses);

    uses.splice(0, 2, { kind: "teamModule", name: "" });
    await expect(
      service.execute("Leads", { expectedRevision: t.revision(), command: retire }, allCommands),
    ).rejects.toMatchObject({ messageKey: "globalSetTeam" });
  });

  it("retains field values across retirement/restore, keeps names reserved and enforces dependencies", async () => {
    const t = setup();
    await t.execute({ type: "field.create", field: scalarField });
    const field = required(t.read().fields.find((field) => field.apiName === scalarField.apiName));
    const row = await t.records.create(
      "Leads",
      { Last_Name: "Synthetic", Company: "Example", Custom_Note: "retained" },
      { expectedRevision: t.revision() },
    );
    const layout = layoutSchema.parse(t.read().layouts[0]);
    required(layout.sections[0]).fields.push(field.id);
    required(required(layout.sections[0]).columns[0]).push(field.id);
    await t.execute({ type: "layout.patch", layout });
    const before = t.read();
    await expect(t.execute({ type: "field.retire", fieldId: field.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(t.read()).toEqual(before);
    const detached = structuredClone(layout);
    required(detached.sections[0]).fields = required(detached.sections[0]).fields.filter(
      (id) => id !== field.id,
    );
    required(detached.sections[0]).columns[0] = required(
      required(detached.sections[0]).columns[0],
    ).filter((id) => id !== field.id);
    await t.execute({ type: "field.retire", fieldId: field.id, layout: detached });
    expect((await t.records.get("Leads", row.id)).fields).not.toHaveProperty("Custom_Note");
    await expect(t.execute({ type: "field.create", field: scalarField })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await t.execute({ type: "field.restore", fieldId: field.id, layout });
    expect(t.read().fields.find((candidate) => candidate.id === field.id)?.apiName).toBe(
      "Custom_Note",
    );
    expect((await t.records.get("Leads", row.id)).fields.Custom_Note).toBe("retained");
    await expect(t.execute({ type: "field.restore", fieldId: field.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("updates module labels and the existing layout without changing layout identity", async () => {
    const t = setup();
    const layout = layoutSchema.parse(t.read().layouts[0]);
    await t.execute({
      type: "module.patch",
      properties: {
        singularLabel: "Prospect",
        pluralLabel: "Prospects",
        defaultLayoutId: layout.id,
      },
    });
    expect((await t.records.getModule("Leads")).pluralLabel).toBe("Prospects");
    await t.execute({ type: "layout.patch", layout: { ...layout, label: "Main" } });
    expect(t.read().layouts).toHaveLength(1);
    expect(t.read().layouts[0]).toMatchObject({ id: layout.id, isDefault: true, label: "Main" });
    expect(t.audit()).toHaveLength(2);
  });

  it("invalid audit metadata rolls back a fully valid candidate", async () => {
    const t = setup();
    await expect(
      t.metadata.applyPatch(
        t.ctx.orgId,
        "Leads",
        0,
        { moduleProperties: { pluralLabel: "Changed" } },
        { actorId: "admin", operation: "module.patch", targetIds: ["Leads"], timestamp: "invalid" },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(t.read().pluralLabel).toBe("Leads");
    expect(t.read().revision).toBe(0);
    expect(t.audit()).toEqual([]);
  });

  it("serializes simultaneous commands: one publish, one stale rejection", async () => {
    const t = setup();
    const request = {
      expectedRevision: t.revision(),
      command: { type: "field.create", field: scalarField },
    };
    const results = await Promise.allSettled([
      t.service.execute("Leads", request, allCommands),
      t.service.execute("Leads", request, allCommands),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find((result) => result.status === "rejected") as PromiseRejectedResult).reason,
    ).toBeInstanceOf(SchemaStaleError);
    expect(t.audit()).toHaveLength(1);
  });

  it("knows a conflict that the storage of another bundle reports", async () => {
    const t = setup();
    // The same class loaded twice: equal in name and code, not in identity.
    const foreign = Object.assign(new ConflictError("Changed"), {
      name: "CustomizationConflictError",
    });
    t.metadata.applyPatch = () => Promise.reject(foreign);
    await expect(t.execute({ type: "field.create", field: scalarField })).rejects.toBeInstanceOf(
      SchemaStaleError,
    );
    t.metadata.applyPatch = () => Promise.reject(new ConflictError("Another reason"));
    await expect(t.execute({ type: "field.create", field: scalarField })).rejects.toThrow(
      "Another reason",
    );
  });
});

describe("layout.save", () => {
  function batch(t: ReturnType<typeof setup>, count = 2): LayoutSaveCommand {
    const create = Array.from({ length: count }, (_, index) => ({
      tempId: `draft-${index}`,
      field: { ...scalarField, apiName: `Batch_${index}`, label: `Batch ${index}` },
    }));
    const layout = layoutSchema.parse(t.read().layouts[0]);
    const section = required(layout.sections.find(({ id }) => id === fieldSections(layout)[0]?.id));
    const ids = create.map(({ tempId }) => tempId).reverse();
    required(section.columns[0]).unshift(...ids);
    section.fields.unshift(...ids);
    return {
      type: "layout.save",
      layout,
      create,
      patch: [],
      retire: [],
    } satisfies CustomizationCommand;
  }

  it("publishes mixed edits and preserves the supplied order in one revision", async () => {
    const t = setup();
    await t.execute({ type: "field.create", field: scalarField, placed: true });
    const removed = required(
      t.read().fields.find(({ apiName }) => apiName === scalarField.apiName),
    ).id;
    const command = batch(t);
    for (const section of command.layout.sections) {
      section.fields = section.fields.filter((id) => id !== removed);
      section.columns = section.columns.map((column) => column.filter((id) => id !== removed));
    }
    const next = await t.execute({
      ...command,
      retire: [removed],
      patch: [{ fieldId: "field:City", properties: { required: true } }],
    });
    expect(t.read().revision).toBe(2);
    expect(next.revision).toBe(t.revision());
    const created = required(next.savedLayout).created;
    const ids = [created["draft-1"], created["draft-0"]];
    expect(fieldSections(required(t.read().layouts[0]))[0]?.columns[0]?.slice(0, 2)).toEqual(ids);
    expect(fieldSections(required(t.read().layouts[0]))[0]?.fields.slice(0, 2)).toEqual(ids);
    expect(t.read().fields.find(({ apiName }) => apiName === "City")?.required).toBe(true);
    expect(t.metadata.retiredFields(t.ctx.orgId, "Leads")).toEqual([
      expect.objectContaining({ id: removed }),
    ]);
    expect(
      t
        .audit()
        .slice(1)
        .map(({ operation, revision }) => [operation, revision]),
    ).toEqual([
      ["layout.save", 2],
      ["field.create", 2],
      ["field.create", 2],
      ["field.patch", 2],
      ["field.retire", 2],
    ]);
    const restored = batch(t, 0);
    const section = required(
      restored.layout.sections.find(({ id }) => id === fieldSections(restored.layout)[0]?.id),
    );
    required(section.columns[0]).push(removed);
    section.fields.push(removed);
    await t.execute({
      ...restored,
      restore: [removed],
      patch: [{ fieldId: removed, properties: { label: "Restored note" } }],
    });
    expect(t.read().fields.find(({ id }) => id === removed)?.label).toBe("Restored note");
    expect(t.read().revision).toBe(3);
  });

  it("rolls everything back and identifies the failed box when publication rejects a field", async () => {
    const t = setup();
    const before = t.read();
    const command = batch(t);
    required(command.create[1]).field = {
      ...scalarField,
      apiName: "Empty_List",
      dataType: "picklist",
    };
    await expect(t.execute(command)).rejects.toMatchObject({
      fieldErrors: { "draft-1": [expect.stringContaining("at least one option")] },
    });
    expect(t.read()).toEqual(before);
    expect(t.audit()).toEqual([]);
  });

  it("reports malformed and duplicate field entries without accepting any changes", async () => {
    const t = setup();
    const command = batch(t);
    required(command.create[0]).field.label = " ";
    required(command.create[1]).field.label = " ";
    await expect(t.execute(command)).rejects.toMatchObject({
      fieldErrors: { "draft-0": [expect.any(String)], "draft-1": [expect.any(String)] },
    });
    const duplicates = batch(t);
    required(duplicates.create[1]).field.apiName = required(
      duplicates.create[0],
    ).field.apiName.toLowerCase();
    await expect(t.execute(duplicates)).rejects.toMatchObject({
      fieldErrors: { "draft-1": [expect.any(String)] },
    });
    expect(t.audit()).toEqual([]);
    expect(t.read().revision).toBe(0);
  });

  it("preserves protected fields and attributes target refusals to their draft ids", async () => {
    const t = setup();
    const command = batch(t);
    await expect(
      t.execute({
        ...command,
        patch: [
          {
            fieldId: "field:Last_Name",
            properties: { required: false },
          },
        ],
      }),
    ).rejects.toMatchObject({ fieldErrors: { "field:Last_Name": [expect.any(String)] } });
    const first = required(command.layout.sections[0]);
    await expect(
      t.execute({
        ...command,
        layout: {
          ...command.layout,
          sections: [
            ...command.layout.sections,
            { ...first, id: "repeated-section", fields: [], columns: first.columns.map(() => []) },
          ],
        },
        patch: [{ fieldId: "field:Last_Name", properties: { required: false } }],
      }),
    ).rejects.toMatchObject({
      fieldErrors: { "field:Last_Name": [expect.any(String)] },
    });
    for (const { field } of command.create) {
      field.dataType = "lookup";
      field.lookup = { module: "Unavailable_Module" };
    }
    await expect(t.execute(command)).rejects.toMatchObject({
      fieldErrors: {
        "draft-0": [expect.any(String)],
        "draft-1": [expect.any(String)],
      },
    });
    expect(t.read().revision).toBe(0);
    expect(t.audit()).toEqual([]);
  });

  it("enforces the route, caller's permissions, and revision", async () => {
    const t = setup();
    const command = batch(t);
    const request = { expectedRevision: t.revision(), command };
    const member = new CustomizationService({ ...t.ctx, role: "member" }, t.metadata, true);
    await expect(member.execute("Leads", request, ["layout.save"])).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(t.service.execute("Leads", request, ["layout.patch"])).rejects.toBeInstanceOf(
      ValidationError,
    );
    await t.execute({ type: "module.patch", properties: { pluralLabel: "Prospects" } });
    await expect(t.service.execute("Leads", request, ["layout.save"])).rejects.toBeInstanceOf(
      SchemaStaleError,
    );
    expect(t.audit().map(({ operation }) => operation)).toEqual(["module.patch"]);
  });

  it("saves and resolves 70 fields in under three seconds", async () => {
    const t = setup();
    const command = batch(t, 70);
    const start = performance.now();
    const result = await t.execute(command);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(Object.keys(required(result.savedLayout).created)).toHaveLength(70);
    expect(t.read().fields.filter(({ apiName }) => apiName.startsWith("Batch_"))).toHaveLength(70);
    expect(t.read().revision).toBe(1);
    expect(t.audit()).toHaveLength(71);
  });
});

it("keeps bulk option labels and the radio limit when publishing layout drafts", async () => {
  const t = setup();
  const layout = layoutSchema.parse(t.read().layouts[0]);
  const options = Array.from({ length: 4 }, (_, index) => ({
    displayValue: `Option ${index}`,
    storedValue: `Value ${index}`,
  }));
  const draft = {
    type: "layout.save",
    layout,
    patch: [],
    retire: [],
    create: [
      {
        tempId: "draft:radio",
        field: {
          ...scalarField,
          dataType: "picklist",
          apiName: "Priority",
          label: "Priority",
          picklist: options,
          radio: { style: "radio", show: "all" },
        },
      },
    ],
  } satisfies LayoutSaveCommand;
  await expect(t.execute(draft)).rejects.toMatchObject({
    fieldErrors: { "draft:radio": [expect.stringContaining("at most 3 options")] },
  });
  const field = required(draft.create[0]).field;
  field.picklist = [{ displayValue: "x".repeat(121), storedValue: "one" }];
  await expect(t.execute(draft)).rejects.toMatchObject({
    fieldErrors: { "draft:radio": [expect.any(String)] },
  });
  expect(t.read().revision).toBe(0);
  field.picklist = options.slice(0, 3);
  await t.execute(draft);
  expect(t.read().fields.find(({ apiName }) => apiName === "Priority")?.picklist).toEqual(
    options.slice(0, 3),
  );
});
