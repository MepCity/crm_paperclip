import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { standardPermissions } from "../../../access";
import { performerOf } from "../../../blueprints/people";
import { BlueprintRunner } from "../../../blueprints/runner";
import {
  testDefinition,
  testRecords,
  testSetup,
  testTransition,
} from "../../../blueprints/testing";
import type { CustomizationCommand } from "../../../customization/commands";
import { CustomizationService } from "../../../customization/service";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
} from "../../../customization/test-fields";
import { RecordLockedError } from "../../../errors";
import type { OrgContext } from "../../../tenancy/types";
import { MAX_MODULE_NAME } from "../../made-modules";
import { createFixtureRecordService } from "../index";
import { fixtureCustomizationPort, fixtureSchemaCoordinator } from "../metadata-projection";
import { loadedStore } from "../open-store";
import { deletedModuleNames, MadeModuleService } from "./service";

const steps = {
  assertProfiles: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  assertTeamspace: vi.fn(async () => {}),
  team: vi.fn(async () => {}),
  settingsUse: vi.fn(async () => ({
    workflowRules: 0,
    savedActions: 0,
    connectedWorkflows: 0,
    assignmentRules: 0,
    approvalProcesses: 0,
    wizards: 0,
    reports: 0,
    dashboardComponents: 0,
  })),
  cleanup: vi.fn(async () => {}),
};
const context = (): OrgContext => ({
  orgId: randomUUID(),
  orgSlug: "made",
  orgName: "Made",
  userId: "maker",
  role: "admin",
});
const service = (ctx: OrgContext) =>
  new MadeModuleService(ctx, {
    steps,
    builtInNames: new Map([
      ["Leads", ["Lead", "Leads", "Müşteri Adayı", "Müşteri Adayları"]],
      ["Invoices", ["Invoice", "Invoices", "Fatura", "Faturalar"]],
    ]),
  });
const named = (singular: string, plural: string, language?: "en" | "tr") => ({
  singular,
  plural,
  profileIds: [],
  ...(language ? { language } : {}),
});

describe("names of a made module", () => {
  it.each([
    ["", "Projects", "singular", "moduleNameMissing"],
    ["Project", "  ", "plural", "moduleNameMissing"],
    ["x".repeat(MAX_MODULE_NAME + 1), "Projects", "singular", "moduleNameTooLong"],
    ["Project", "<b>", "plural", "moduleNameCharacters"],
    ["-Project", "Projects", "singular", "moduleNameCharacters"],
    ["CustomModule7", "Projects", "singular", "moduleNameCharacters"],
  ])("refuses %j and %j", async (singular, plural, field, key) => {
    await expect(service(context()).create(named(singular, plural))).rejects.toMatchObject({
      code: "validation",
      fieldErrorTexts: expect.objectContaining({ [field]: [expect.objectContaining({ key })] }),
    });
  });

  it("refuses the names of other modules in either language and any case", async () => {
    const ctx = context();
    await service(ctx).create(named("Işık", "Işıklar"));
    for (const [singular, plural] of [
      ["Bill", "invoices"],
      ["FATURA", "Bills"],
      ["Işık", "Lamps"],
      ["Işıklar", "Lamps"],
    ] as const)
      await expect(service(ctx).create(named(singular, plural))).rejects.toMatchObject({
        messageKey: "moduleNameTaken",
      });
    expect(await service(ctx).list()).toHaveLength(1);
  });

  it("starts with labels in the maker's language", async () => {
    const ctx = context();
    const made = await service(ctx).create(named("Proje", "  Projeler ", "tr"));
    const module = await createFixtureRecordService(ctx).getModule(made.apiName);
    expect(module).toMatchObject({ singularLabel: "Proje", pluralLabel: "Projeler" });
    expect(module.fields.find((field) => field.apiName === "Name")).toMatchObject({
      label: "Proje Adı",
      required: true,
    });
    expect(
      fixtureCustomizationPort().readEffectiveSync(ctx.orgId, made.apiName).layouts[0]?.label,
    ).toBe("Standard");
    expect(module.layout.map((section) => section.label)).toEqual([
      "Proje Görseli",
      "Proje Bilgileri",
    ]);
    const views = await createFixtureRecordService(ctx).listViews(made.apiName);
    expect(views.map((view) => view.name)).toEqual([
      "All Projeler",
      "My Projeler",
      "All Locked Projeler",
    ]);
  });
});

describe("records of a made module", () => {
  it.each(["standard", "made"])("come back as they were stored in a %s module", async (kind) => {
    const ctx = context();
    const made = kind === "made" && (await service(ctx).create(named("Project", "Projects")));
    const module = made ? made.apiName : "Leads";
    const own = (apiName: string, more: object) =>
      ({ ...fieldBase, apiName, label: apiName, ...more }) as NewField;
    await addTestFields(ctx, module, [
      own("Empty", { dataType: "text", maxLength: 20 }),
      own("Long", { dataType: "text", maxLength: 20 }),
    ]);
    const records = createFixtureRecordService(ctx);
    const { id } = await records.create(module, {
      ...(made ? { Name: "Bridge" } : { Last_Name: "Bridge", Company: "Example" }),
      Long: "a long value",
    });
    const before = await records.get(module, id);
    await records.delete(module, [id]);
    const { fields, revision } = await records.getModuleProjection(module);
    const fieldId = fields.find(({ apiName }) => apiName === "Empty")?.id ?? "";
    const properties = { required: true };
    const command = { type: "field.patch", fieldId, properties } as CustomizationCommand;
    await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      module,
      { expectedRevision: revision, command },
      [command.type],
    );
    // The settings refuse a shorter limit while such a value is stored, but older data may have it.
    const stored = loadedStore(ctx.orgId)?.modules.get(module)?.deletedRecords?.get(id);
    Object.assign(stored?.fields ?? {}, { Long: "longer than the limit" });
    const { entries } = await records.recycleBin.list({});
    await records.recycleBin.restore(entries.map((entry) => entry.id));
    expect((await records.get(module, id)).fields).toEqual({
      ...before.fields,
      Long: "longer than the limit",
    });
    // What is entered from now on follows the settings.
    await expect(records.update(module, id, { Empty: null })).rejects.toMatchObject({
      code: "validation",
    });
  });

  it("creates, changes, finds, deletes and restores", async () => {
    const ctx = context();
    const { apiName } = await service(ctx).create(named("Project", "Projects"));
    const records = createFixtureRecordService(ctx);
    await expect(records.create(apiName, { Email: "a@example.test" })).rejects.toMatchObject({
      code: "validation",
    });
    const bridge = await records.create(apiName, { Name: "Bridge", Email: "a@example.test" });
    expect(bridge.fields).toMatchObject({ Name: "Bridge", Owner: "maker", Created_By: "maker" });
    await records.update(apiName, bridge.id, { Name: "Long Bridge" });
    const [group] = (await records.search({ text: "long bri" })).filter(
      (found) => found.module === apiName,
    );
    expect(group?.records.map((record) => record.id)).toEqual([bridge.id]);
    await records.delete(apiName, [bridge.id]);
    await expect(records.get(apiName, bridge.id)).rejects.toThrow();
    const bin = await records.recycleBin.list({});
    const entry = bin.entries.find((item) => item.recordId === bridge.id);
    expect(entry).toMatchObject({ module: apiName, name: "Long Bridge" });
    await records.recycleBin.restore([entry?.id ?? ""]);
    expect((await records.get(apiName, bridge.id)).fields.Name).toBe("Long Bridge");
  });

  it("carries notes, files and activities, which go with it", async () => {
    const ctx = context();
    const { apiName: module } = await service(ctx).create(named("Project", "Projects"));
    const records = createFixtureRecordService(ctx);
    const { id } = await records.create(module, { Name: "Bridge" });
    const note = await records.create("Notes", { Parent_Id: { module, id }, Note_Content: "Hi" });
    const task = await records.create("Tasks", { Subject: "Call", What_Id: { module, id } });
    expect(task.fields.What_Id).toEqual({ module, id, name: "Bridge" });
    await records.delete(module, [id]);
    await expect(records.get("Notes", note.id)).rejects.toThrow();
    const foreign = createFixtureRecordService(context());
    await expect(
      foreign.create("Tasks", { Subject: "Call", What_Id: { module, id } }),
    ).rejects.toMatchObject({ code: "validation" });
  });
});

describe("a blueprint on a made module", () => {
  it("takes records in, runs a transition and goes with the module", async () => {
    const ctx = context();
    const { apiName: module } = await service(ctx).create(named("Project", "Projects"));
    const command: CustomizationCommand = {
      type: "field.create",
      field: {
        ...fieldBase,
        apiName: "Stage",
        label: "Stage",
        dataType: "picklist",
        picklist: fieldOptions("Open", "Closed"),
      },
    };
    await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      module,
      {
        expectedRevision: fixtureSchemaCoordinator().metadata.revision(ctx.orgId, module),
        command,
      },
      [command.type],
    );
    const setup = testSetup();
    const head = { name: "Project flow", description: "" };
    const created = await setup.create(ctx, {
      ...head,
      module,
      field: "Stage",
      criteria: null,
      continuous: false,
    });
    await setup.publish(ctx, created.id, created.revision, {
      head,
      definition: testDefinition([testTransition("open", [""], "Open")]),
    });
    const { id } = await testRecords(ctx).create(module, { Name: "Bridge" });
    const access = performerOf({
      orgId: ctx.orgId,
      userId: ctx.userId,
      version: 1,
      profile: { id: "p", kind: "administrator", permissions: standardPermissions() },
      fieldRows: [],
      roles: [{ id: "top", name: "Top", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: ctx.userId, roleId: "top", profileId: "p" }],
      groupMembers: [],
      defaults: [],
      rules: [],
    });
    const runner = new BlueprintRunner({
      performer: async () => access,
      system: (as) => testRecords(as),
      records: (as, { transition } = {}) =>
        testRecords(as, {
          system: false,
          access: async () => access.snapshot,
          ...(transition ? { transition } : {}),
        }),
    });
    const status = await runner.status(ctx, module, id);
    expect(status?.transitions.map(({ name }) => name)).toEqual(["open"]);
    await runner.take(ctx, {
      module,
      recordId: id,
      blueprintId: created.id,
      version: status?.version,
      from: "",
      transitionId: "open",
    });
    expect((await testRecords(ctx).get(module, id)).fields.Stage).toBe("Open");
    expect((await service(ctx).deletion(module)).blueprints).toBe(1);
    await service(ctx).delete(module);
    expect((await setup.list(ctx)).map(({ name }) => name)).not.toContain(head.name);
  });
});

describe("arranging and deleting made modules", () => {
  const three = async (ctx: OrgContext) => {
    const names: string[] = [];
    for (const [one, many] of [
      ["Project", "Projects"],
      ["Site", "Sites"],
      ["Machine", "Machines"],
    ] as const)
      names.push((await service(ctx).create(named(one, many))).apiName);
    return names as [string, string, string];
  };
  const order = async (ctx: OrgContext) =>
    (await service(ctx).list()).map(({ apiName }) => apiName);

  it("moves the named modules among their own places and hides one", async () => {
    const ctx = context();
    const [first, second, third] = await three(ctx);
    await service(ctx).arrange([{ apiName: third }, { apiName: first }]);
    expect(await order(ctx)).toEqual([third, second, first]);
    await service(ctx).arrange([{ apiName: second, visible: false }]);
    const hidden = (await service(ctx).list()).filter((module) => module.hidden);
    expect(hidden.map(({ apiName }) => apiName)).toEqual([second]);
    await expect(service(ctx).arrange([{ apiName: "Leads" }])).rejects.toMatchObject({
      messageKey: "moduleNotFound",
    });
    await expect(service(context()).arrange([{ apiName: first }])).rejects.toMatchObject({
      messageKey: "moduleNotFound",
    });
  });

  it("counts what goes along, deletes only that and never gives the name out again", async () => {
    const ctx = context();
    const [module, other] = await three(ctx);
    const records = createFixtureRecordService(ctx);
    const { id } = await records.create(module, { Name: "Bridge" });
    const binned = await records.create(module, { Name: "Old" });
    await records.delete(module, [binned.id]);
    const note = await records.create("Notes", { Parent_Id: { module, id }, Note_Content: "Hi" });
    const task = await records.create("Tasks", { Subject: "Call", What_Id: { module, id } });
    const kept = await records.create(other, { Name: "Yard" });
    const free = await records.create("Tasks", { Subject: "Free" });
    expect(await service(ctx).deletion(module)).toMatchObject({
      records: 1,
      deletedRecords: 1,
      notes: 1,
      activities: 1,
      pointers: [],
    });
    await expect(service(context()).delete(module)).rejects.toMatchObject({
      messageKey: "moduleNotFound",
    });
    steps.cleanup.mockClear();
    expect(await service(ctx).delete(module)).toBe("Projects");
    expect(await deletedModuleNames(ctx)).toEqual({ [module]: "Projects" });
    expect(steps.cleanup).toHaveBeenCalledWith(ctx, module);
    expect(await order(ctx)).not.toContain(module);
    await expect(records.get(module, id)).rejects.toThrow();
    await expect(records.get("Notes", note.id)).rejects.toThrow();
    await expect(records.get("Tasks", task.id)).rejects.toThrow();
    expect((await records.get(other, kept.id)).fields.Name).toBe("Yard");
    expect((await records.get("Tasks", free.id)).fields.Subject).toBe("Free");
    expect((await records.recycleBin.list({})).entries).toEqual([]);
    await expect(service(ctx).delete(module)).rejects.toMatchObject({
      messageKey: "moduleNotFound",
    });
    const again = await service(ctx).create(named("Project", "Projects"));
    expect([module, other]).not.toContain(again.apiName);
  });

  it("locks its records by rule and leaves no lock behind when it goes", async () => {
    const ctx = context();
    const [module, other] = await three(ctx);
    const records = createFixtureRecordService(ctx);
    for (const name of [module, other])
      await records.locking.configure(name, {
        manual: false,
        automatic: true,
        rules: [
          { name: "Built", criteria: { field: "Name", comparator: "equal", value: "Bridge" } },
        ],
        exemptProfiles: [],
        restrictedActions: ["edit", "delete"],
        editableFields: [],
      });
    const bridge = await records.create(module, { Name: "Bridge" });
    const kept = await records.create(other, { Name: "Bridge" });
    await expect(records.update(module, bridge.id, { Name: "Road" })).rejects.toBeInstanceOf(
      RecordLockedError,
    );
    await expect(records.delete(module, [bridge.id])).rejects.toBeInstanceOf(RecordLockedError);
    await service(ctx).delete(module);
    const store = loadedStore(ctx.orgId);
    expect([...(store?.locking.keys() ?? [])]).toEqual([other]);
    expect([...(store?.locks.keys() ?? [])]).toEqual([`${other}/${kept.id}`]);
  });

  it("finishes a cleanup that stopped in the middle", async () => {
    const ctx = context();
    const [module] = await three(ctx);
    steps.cleanup.mockClear().mockRejectedValueOnce(new Error("stopped"));
    await service(ctx)
      .delete(module)
      .catch(() => {});
    expect(await order(ctx)).not.toContain(module);
    expect(steps.cleanup).toHaveBeenCalledTimes(2);
    await service(ctx).list();
    expect(steps.cleanup).toHaveBeenCalledTimes(2);
  });

  it("refuses while a field of another module points to it", async () => {
    const ctx = context();
    const [module] = await three(ctx);
    const run = (command: CustomizationCommand) =>
      new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
        "Contacts",
        {
          expectedRevision: fixtureSchemaCoordinator().metadata.revision(ctx.orgId, "Contacts"),
          command,
        },
        [command.type],
      );
    const lookup = (apiName: string, target: string): CustomizationCommand => ({
      type: "field.create",
      field: {
        ...fieldBase,
        apiName,
        label: "Main Project",
        dataType: "lookup",
        lookup: { module: target },
      },
    });
    const misfit = { fieldErrorTexts: { lookup: [{ key: "lookupTarget" }] } };
    await expect(run(lookup("Nowhere", "CustomModule99"))).rejects.toMatchObject(misfit);
    await run(lookup("Main_Project", module));
    const pointer = { module: "Contacts", label: "Main Project" };
    expect((await service(ctx).deletion(module)).pointers).toEqual([pointer]);
    await expect(service(ctx).delete(module)).rejects.toMatchObject({ messageKey: "moduleInUse" });
    expect(await order(ctx)).toContain(module);
    // So do a list of links and a column of a subform.
    const link = (target: string) => ({ dataType: "lookup" as const, lookup: { module: target } });
    const others = (target: string): CustomizationCommand[] => [
      {
        type: "field.create",
        field: {
          ...{ ...fieldBase, ...link(target), massUpdate: false },
          ...{ apiName: "Projects", label: "Projects" },
          ...{ dataType: "multiselectlookup", acceptsJsonArray: true, relatedLabel: "People" },
        },
      },
      {
        type: "field.create",
        field: {
          ...{ ...fieldBase, massUpdate: false, apiName: "Work", label: "Work" },
          ...{ dataType: "subform", acceptsJsonArray: true },
          subform: {
            ...{ type: "standard", maxRows: 5, reorder: false },
            columns: [{ apiName: "Project", label: "Project", ...link(target) }],
          },
        },
      },
    ];
    for (const command of others("CustomModule99"))
      await expect(run(command)).rejects.toMatchObject(misfit);
    for (const command of others(module)) await run(command);
    expect((await service(ctx).deletion(module)).pointers).toHaveLength(3);
    for (const { apiName, id } of (
      await createFixtureRecordService(ctx).getModuleProjection("Contacts")
    ).fields)
      if (["Projects", "Work"].includes(apiName))
        await run({ type: "field.retire", fieldId: id ?? "" });
    expect((await service(ctx).deletion(module)).pointers).toEqual([pointer]);
    const fields = (await createFixtureRecordService(ctx).getModuleProjection("Contacts")).fields;
    const fieldId = fields.find((field) => field.apiName === "Main_Project")?.id ?? "";
    await run({ type: "field.retire", fieldId });
    await service(ctx).delete(module);
    expect(await order(ctx)).not.toContain(module);
    // The field cannot come back without the module it points to.
    await expect(run({ type: "field.restore", fieldId })).rejects.toMatchObject(misfit);
  });
});
