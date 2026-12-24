import type { OrgContext } from "@crm/core";
import {
  cloneProfile,
  getAccessSnapshot,
  getProfile,
  listProfiles,
  removeTeamMember,
  setTeamMembers,
  toClientPermissions,
  updateProfile,
} from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import type { DashboardComponent } from "@crm/core/dashboards";
import { listDeletions, noteDeletions } from "@crm/core/data-admin";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "@crm/core/format";
import { Incentives } from "@crm/core/incentives";
import { maskableModules, maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import type { MaskingInput } from "@crm/core/masking/model";
import { createPartnerPrograms } from "@crm/core/partners";
import { createRecordAccessChecker } from "@crm/core/records/access-policy";
import { linkIds, type TeamspaceInput } from "@crm/core/teamspaces";
import { addAccessTestMember, createTestOrganization, installTestApps } from "@crm/core/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mutateTagCatalogueAction } from "@/app/crm/[orgSlug]/tags/actions";
import { abm } from "@/lib/abm";
import { getBlueprintSetup } from "@/lib/blueprints";
import { getCustomizationService } from "@/lib/customization";
import { dashboardPort, findDashboard } from "@/lib/dashboards/dashboards";
import { saveReport } from "@/lib/definitions/actions";
import { definitionPorts } from "@/lib/definitions/ports";
import { getFeedService } from "@/lib/feeds";
import { getKioskSetup } from "@/lib/kiosks";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordLinks, getRecordService, getTagService } from "@/lib/records";
import { getTeamspaces } from "@/lib/teamspaces";
import { createKiosk, publishKiosk } from "@/modules/kiosks/actions";
import { loadPlaceFields } from "@/modules/ui-builder/actions";
import { getTemplateStore } from "@/server/mail/templates";
import { createQueueView, loadQueueLayout } from "@/server/work-queues";

const session = vi.hoisted(() => ({ ctx: undefined as unknown }));
vi.mock("@/lib/session", async (original) => ({
  ...(await original<object>()),
  requireOrgContext: async () => session.ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

/** What somebody with every right of the organization, but not in the module, is told about it. */
describe("a team module that is closed to somebody who sets up the organization", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  const people = {} as Record<"founder" | "outsider", OrgContext>;
  let module: string;
  /** An organization module that a field of the team module points to. */
  let target: string;

  // The context of the next request, which reads the rights again.
  const as = (who: keyof typeof people): OrgContext => {
    const { accessVersion: _old, ...ctx } = people[who];
    session.ctx = ctx;
    return ctx;
  };
  const failure = (work: Promise<unknown>) =>
    work.then(
      () => expect.unreachable("was accepted"),
      (error: { code: string; message: string }) => error,
    );

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.username = "crm_app";
    url.password = "test-runtime";
    vi.stubEnv("CRM_DATABASE_URL", url.toString());
    org = await createTestOrganization();
    await installTestApps(org.ctx, "prm", "incentives", "abm");
    const standard = (await listProfiles(org.ctx)).find(({ kind }) => kind === "standard");
    const source = standard?.id ?? "";
    const { permissions } = await getProfile(org.ctx, source);
    const { id: wide } = await cloneProfile(org.ctx, { sourceProfileId: source, name: "Wide" });
    const all = Object.entries(permissions.admin).map(([key, value]) => [
      key,
      typeof value === "boolean" ? true : value,
    ]);
    await updateProfile(org.ctx, {
      profileId: wide,
      permissions: { ...permissions, admin: Object.fromEntries(all) },
    });
    for (const who of ["founder", "outsider"] as const)
      people[who] = (await addAccessTestMember(org.ctx, { profile: wide })).ctx;
    const modules = getMadeModules(as("founder"));
    const made = await modules.createTeam({
      ...{ singular: "Zqleave", plural: "Zqleaves", teamspaceId: "default", folderId: null },
    });
    module = made.apiName;
    target = (
      await getMadeModules(org.ctx).create({
        singular: "Site",
        plural: "Sites",
        profileIds: [wide],
      })
    ).apiName;
    const lookup = { ...fieldBase, dataType: "lookup" };
    await addTestFields(org.ctx, module, [
      { ...lookup, label: "Zqlead", apiName: "Zqlead", lookup: { module: "Leads" } } as NewField,
      { ...lookup, label: "Zqsite", apiName: "Zqsite", lookup: { module: target } } as NewField,
      { ...fieldBase, label: "Zqpay", apiName: "Zqpay", dataType: "currency" } as NewField,
      { ...fieldBase, label: "Zqday", apiName: "Zqday", dataType: "date" } as NewField,
      ...["Accounts", "Partner_Companies"].map(
        (name) =>
          ({
            ...lookup,
            label: `Zq ${name}`,
            apiName: `Zq${name}`,
            lookup: { module: name },
          }) as NewField,
      ),
    ]);
  }, 120_000);
  afterAll(() => vi.unstubAllEnvs());

  it("keeps its fields from the variables of a component", async () => {
    as("founder");
    expect(JSON.stringify(await loadPlaceFields(org.org.slug, module))).toContain("Zqlead");
    as("outsider");
    expect(await loadPlaceFields(org.org.slug, module)).toMatchObject({ ok: false });
  });

  it("is not named by the fields that link to several modules", async () => {
    const targets = async (who: keyof typeof people) => {
      const { fields } = await getRecordService(as(who)).getModuleProjection("Tasks");
      return fields.find(({ apiName }) => apiName === "What_Id")?.lookup?.modules;
    };
    expect(await targets("founder")).toContain(module);
    const seen = await targets("outsider");
    expect(seen).toContain(target);
    expect(seen).not.toContain(module);
    expect(
      JSON.stringify((await getRecordService(as("outsider")).getModule("Notes")).fields),
    ).not.toContain(module);
  });

  it("is not in what the browser learns about the rights of a person", async () => {
    const listed = async (ctx: OrgContext) =>
      Object.keys(toClientPermissions(await getAccessSnapshot(ctx), ["Leads", module]).modules);
    expect(await listed(as("founder"))).toEqual(["Leads", module]);
    expect(await listed(org.ctx)).toEqual(["Leads", module]);
    expect(await listed(as("outsider"))).toEqual(["Leads"]);
  });

  it("leaves its tags to its administrators", async () => {
    const change = (who: keyof typeof people, mutation: { kind: "create"; name: string }) => {
      as(who);
      return mutateTagCatalogueAction(org.org.slug, module, mutation);
    };
    expect(await change("founder", { kind: "create", name: "Zqtag" })).toMatchObject({
      status: "success",
    });
    expect(await change("outsider", { kind: "create", name: "Intruder" })).toMatchObject({
      status: "error",
    });
    const tags = getTagService(as("outsider"));
    await expect(tags.listTags(module)).rejects.toMatchObject({ code: "not_found" });
    await expect(tags.createTag(module, { name: "Intruder" })).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await getTagService(as("founder")).listTags(module)).map(({ name }) => name)).toEqual([
      "Zqtag",
    ]);
  });

  it("keeps a kiosk that works with it, whatever the kiosk opens from", async () => {
    const kiosks = getKioskSetup();
    const made = await kiosks.create(as("founder"), {
      ...{ name: "Zqkiosk", apiName: "Zqkiosk", description: "", module: null },
    });
    const definition = {
      start: "a",
      elements: [
        {
          ...{ kind: "action", id: "a", name: "Make", x: 0, y: 0, next: null, failure: null },
          action: {
            ...{ kind: "create", module, parent: null },
            fields: [{ field: "Name", value: { kind: "fixed", value: "Zqvalue" } }],
          },
        },
      ],
    };
    const head = { name: "Zqkiosk", description: "" };
    await kiosks.publish(as("founder"), made.id, made.revision, { head, definition } as never);
    expect((await kiosks.list(as("founder"))).map(({ name }) => name)).toEqual(["Zqkiosk"]);
    expect(await kiosks.list(as("outsider"))).toEqual([]);
    await expect(kiosks.get(as("outsider"), made.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(kiosks.copy(as("outsider"), made.id, "Copy")).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("takes no incentive plan of somebody else, and names none", async () => {
    const incentives = new Incentives({});
    const today = zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE);
    const plan = {
      ...{ name: "Zqplan", code: "Z-1", description: "", type: "transaction", basis: "total" },
      event: {
        ...{ module, when: "both", criteria: null, dateField: null, recipientField: "Owner" },
        ...{ amountField: "Zqpay", itemsField: null, itemAmount: "Net_Total" },
      },
      adjustment: {
        ...{ days: 30, from: "event", clawback: { kind: "none" }, clawbackApproval: true },
      },
      quota: null,
      sets: [
        {
          ...{ name: "", products: null },
          structure: { kind: "fixed", value: "percent", amount: 5, tiers: [] },
        },
      ],
      recipients: [{ kind: "user", id: people.founder.userId }],
      approval: { steps: [], method: "all", order: "sequential", allowSelf: false },
      ...{ from: today, to: today },
    } as never;
    const offered = async (who: keyof typeof people) =>
      (await incentives.choices(as(who))).modules.map((one) => one.module);
    expect(await offered("founder")).toContain(module);
    expect(await offered("outsider")).not.toContain(module);
    await expect(incentives.savePlan(as("outsider"), null, plan)).rejects.toMatchObject({
      fieldErrors: { event: ["module"] },
    });
    const id = await incentives.savePlan(as("founder"), null, plan);
    expect((await incentives.plans(as("founder"))).map(({ name }) => name)).toEqual(["Zqplan"]);
    expect(await incentives.plans(as("outsider"))).toEqual([]);
    for (const work of [
      () => incentives.plan(as("outsider"), id),
      () => incentives.activate(as("outsider"), id),
      () => incentives.endPlan(as("outsider"), id),
      () => incentives.removePlan(as("outsider"), id),
    ])
      await expect(work()).rejects.toMatchObject({ code: "not_found" });
  });

  it("is left out of a dashboard and a work queue that others share", async () => {
    const component = (id: string, name: string) => ({
      ...{ id, type: "column", title: `Of ${name}`, module: name, criteria: null, reportId: null },
      ...{ measure: { function: "count" }, dateField: "Created_Time", order: "group", limit: null },
      grouping: { field: "Owner", direction: "asc" },
      ...{ period: null, compare: false, target: null, rows: [], width: 6, height: 3 },
    });
    const everyone = { access: "everyone" as const, sharedUsers: [], sharedRoles: [] };
    const board = await (await dashboardPort()).create(
      as("founder"),
      {
        ...{ name: "Board", description: "", folder: "", period: null, ...everyone },
        filter: { module, fields: ["Owner"] },
        components: [
          component("a", module),
          component("b", "Leads"),
        ] as unknown as DashboardComponent[],
      },
      { idempotencyKey: crypto.randomUUID() },
    );
    if (!board.ok) throw new Error(JSON.stringify(board.error));
    const components = async (who: keyof typeof people) =>
      (await findDashboard(as(who), board.value.id))?.components.map(({ id }) => id);
    expect(await components("founder")).toEqual(["a", "b"]);
    expect(await components("outsider")).toEqual(["b"]);
    expect((await findDashboard(as("founder"), board.value.id))?.filter).toBeDefined();
    expect((await findDashboard(as("outsider"), board.value.id))?.filter).toBeUndefined();

    const queue = (name: string) => ({
      ...{ id: crypto.randomUUID(), name: `Of ${name}`, module: name },
      viewId: `all-${name.toLowerCase()}`,
    });
    const { view } = await createQueueView(as("founder"), {
      name: "Queues",
      sharing: { access: "everyone", userIds: [], roleIds: [] },
      queues: [queue(module), queue("Leads")],
    });
    const queues = async (who: keyof typeof people) =>
      (await loadQueueLayout(as(who))).views.find(({ id }) => id === view.id)?.queues.length;
    expect(await queues("founder")).toBe(2);
    expect(await queues("outsider")).toBe(1);
  });

  it("holds a field and a module it uses without being named", async () => {
    const { reports } = await definitionPorts();
    const report = await reports.create(
      as("founder"),
      {
        ...{ name: "Zqreport", description: "", module: "Leads", folder: "", criteria: null },
        ...{ columns: ["Company"], aggregates: [], sort: null, grouping: [] },
        related: [{ module, link: "Zqlead", type: "child", include: "all" }],
      } as never,
      { idempotencyKey: crypto.randomUUID() },
    );
    if (!report.ok) throw new Error(JSON.stringify(report.error));
    const uses = async (who: keyof typeof people) => {
      const service = await getCustomizationService(as(who)).prepare();
      return service.fieldUses("Leads", "field:Company");
    };
    expect(await uses("founder")).toContainEqual({ kind: "report", name: "Zqreport" });
    const told = await uses("outsider");
    expect(told).toContainEqual({ kind: "teamModule", name: "" });
    expect(JSON.stringify(told)).not.toContain("Zq");

    const pointers = async (who: keyof typeof people) => {
      const found = await getMadeModules(as(who)).deletion(target);
      return [found.pointers, found.teamPointers];
    };
    expect(await pointers("founder")).toEqual([[{ module, label: "Zqsite" }], false]);
    expect(await pointers("outsider")).toEqual([[], true]);
    const refused = await failure(getMadeModules(as("outsider")).delete(target));
    expect(refused.code).toBe("conflict");
    expect(refused.message).not.toContain("Zq");
  });

  it("is not in the history of what the admin tools deleted", async () => {
    await noteDeletions(as("founder"), "workflows" as never, [
      { name: "Zqrule", module },
      { name: "Lead rule", module: "Leads" },
      { name: "No module", module: null },
    ]);
    const names = async (who: keyof typeof people) =>
      (await listDeletions(as(who), { tools: ["workflows" as never] }))
        .map(({ name }) => name)
        .sort();
    expect(await names("founder")).toEqual(["Lead rule", "No module", "Zqrule"]);
    expect(await names("outsider")).toEqual(["Lead rule", "No module"]);
  });

  it("is not in a teamspace for those outside it, and stays there when they change it", async () => {
    const spaces = getTeamspaces();
    const change = async (who: keyof typeof people, items: TeamspaceInput["items"]) => {
      const { revision, name, description, icon, adminUserId } = await spaces.get(
        as(who),
        "default",
      );
      return spaces.update(as(who), "default", revision, {
        ...{ name, description, icon, items, known: ["leads"], everyone: true, subjects: [] },
        adminUserId: adminUserId ?? people.founder.userId,
      });
    };
    const folder = (links: string[]) => ({ kind: "folder" as const, id: "f", name: "Mine", links });
    const seen = async (who: keyof typeof people) => {
      const { items } = await spaces.get(as(who), "default");
      return linkIds(items ?? []);
    };
    await change("founder", [folder(["leads", module])]);
    expect(await seen("founder")).toEqual(["leads", module]);
    for (const told of [
      await spaces.get(as("outsider"), "default"),
      await spaces.list(as("outsider")),
      await spaces.mine(as("outsider")),
      await change("outsider", [{ kind: "link", id: "deals" }, folder(["leads"])]),
    ])
      expect(JSON.stringify(told)).not.toContain(module);
    expect((await spaces.get(as("founder"), "default")).items).toEqual([
      { kind: "link", id: "deals" },
      folder(["leads", module]),
    ]);
    // Without its folder it stands below everything; naming it does not move it either.
    await change("outsider", [{ kind: "link", id: module }]);
    expect((await spaces.get(as("founder"), "default")).items).toEqual([
      { kind: "link", id: module },
    ]);
  });

  it("answers a report and a dashboard like a module that is not there", async () => {
    const report = async (who: keyof typeof people, name: string, column: string) => {
      as(who);
      return saveReport(
        org.org.slug,
        {
          ...{ name: "Probe", description: "", module: name, folder: "", criteria: null },
          ...{ columns: [column], aggregates: [], sort: null, grouping: [] },
        },
        { idempotencyKey: crypto.randomUUID() },
      );
    };
    const dashboard = async (who: keyof typeof people, name: string, field: string) =>
      (await dashboardPort()).create(
        as(who),
        {
          ...{ name: "Probe", description: "", folder: "", period: null, access: "private" },
          ...{ sharedUsers: [], sharedRoles: [] },
          components: [
            {
              ...{ id: "a", type: "kpi", title: "Probe", module: name, criteria: null },
              ...{ measure: { function: "sum", field }, dateField: "Created_Time", rows: [] },
              ...{ reportId: null, grouping: null, order: "group", limit: null, period: null },
              ...{ compare: false, target: null, width: 6, height: 3 },
            },
          ] as unknown as DashboardComponent[],
        },
        { idempotencyKey: crypto.randomUUID() },
      );
    const filter = async (who: keyof typeof people, name: string, field: string) =>
      (await dashboardPort()).create(
        as(who),
        {
          ...{ name: "Filter", description: "", folder: "", period: null, access: "private" },
          ...{ sharedUsers: [], sharedRoles: [], components: [] },
          filter: { module: name, fields: [field === "Zqpay" ? "Owner" : field] },
        },
        { idempotencyKey: crypto.randomUUID() },
      );
    for (const save of [report, dashboard, filter]) {
      expect((await save("founder", module, "Zqpay")).ok, save.name).toBe(true);
      const absent = await save("outsider", "CustomModule999", "Zqpay");
      expect(absent.ok).toBe(false);
      for (const field of ["Zqpay", "Nothing"])
        expect(await save("outsider", module, field), save.name).toEqual(absent);
    }
  });

  it("does not let the log name a kiosk that ever worked with it", async () => {
    as("founder");
    const made = await createKiosk(org.org.slug, {
      ...{ name: "Zqlogged", apiName: "Zqlogged", description: "", module: null },
    });
    if (!made.ok) throw new Error(JSON.stringify(made));
    const { revision } = await getKioskSetup().get(as("founder"), made.value);
    const published = await publishKiosk(org.org.slug, made.value, revision, {
      head: { name: "Zqlogged", description: "" },
      definition: {
        start: "a",
        elements: [
          {
            ...{ kind: "action", id: "a", name: "Make", x: 0, y: 0, next: null, failure: null },
            action: {
              ...{ kind: "create", module, parent: null },
              fields: [{ field: "Name", value: { kind: "fixed", value: "Zqvalue" } }],
            },
          },
        ],
      },
    } as never);
    expect(published.ok, JSON.stringify(published)).toBe(true);
    const logged = async (who: keyof typeof people) =>
      (await listAudit(as(who), { entity: "setting:kiosks" })).entries.map(({ action }) => action);
    expect(await logged("founder")).toEqual(["published", "created"]);
    expect(await logged("outsider")).toEqual([]);
  });

  it("takes no part in account-based marketing and partner programs, which others read", async () => {
    // Not even for an administrator of the organization, who opens every module.
    const accounts = (await abm(org.ctx).choices()).accounts;
    expect(accounts.map((one) => one.module)).toContain("Accounts");
    expect(JSON.stringify(accounts)).toContain("Deals");
    expect(JSON.stringify(accounts)).not.toContain(module);
    const counted = (await createPartnerPrograms().requirementModules(org.ctx)).map(
      (one) => one.module,
    );
    expect(counted).toContain("Deals");
    expect(counted).not.toContain(module);
  });

  it("names its records to nobody outside through a connection or a mention", async () => {
    const record = await getRecordService(as("founder")).create(module, { Name: "Zqsecret" });
    const lead = await getRecordService(org.ctx).create("Leads", {
      ...{ Last_Name: "Shared", Company: "C", Owner: people.outsider.userId },
    });
    const connected = async (who: OrgContext) =>
      (
        await getRecordLinks(who).connections("Leads", lead.id, {}, [
          { module, id: record.id, workflow: "Zqflow", connectedTime: new Date().toISOString() },
        ])
      ).records.map(({ name }) => name);
    expect(await connected(org.ctx)).toEqual(["Zqsecret"]);
    expect(await connected(as("outsider"))).toEqual([]);
    const connect = (to: string) =>
      failure(
        getRecordLinks(as("outsider")).connect("Leads", lead.id, [{ module: to, id: record.id }]),
      );
    const [known, absent] = [await connect(module), await connect("CustomModule999")];
    expect([known.code, known.message]).toEqual([absent.code, absent.message]);

    // Feeds, and so mentions, know no made module at all.
    const post = { body: "<p>Zqtalk</p>", recordModule: module, recordId: record.id };
    await expect(
      getFeedService(as("founder")).createPost({
        ...post,
        mentionUserIds: [people.outsider.userId],
      }),
    ).rejects.toMatchObject({ fieldErrors: { recordModule: expect.anything() } });
  });

  it("opens to its founder alone when its teamspace goes while it is made", async () => {
    const spaces = getTeamspaces();
    for (const wait of [0, 5, 20, 60]) {
      const space = await spaces.create(as("founder"), {
        ...{ name: `Short ${wait}`, description: "", icon: "", items: [], known: [] },
        ...{ adminUserId: people.founder.userId, everyone: false },
        subjects: [{ kind: "user", id: people.founder.userId }],
      });
      const [made, gone] = await Promise.allSettled([
        getMadeModules(as("founder")).createTeam({
          ...{
            singular: `Zqs${wait}`,
            plural: `Zqp${wait}`,
            teamspaceId: space.id,
            folderId: null,
          },
        }),
        new Promise((resolve) => setTimeout(resolve, wait)).then(() =>
          spaces.remove(as("founder"), space.id),
        ),
      ]);
      // Either there was no teamspace any more, or it stays, or the module is in the common one.
      if (made.status === "rejected") {
        expect(made.reason, String(wait)).toMatchObject({ code: "validation" });
        continue;
      }
      const { apiName } = made.value;
      expect(gone.status === "fulfilled" || gone.reason.code === "conflict").toBe(true);
      const { id } = await getRecordService(as("founder")).create(apiName, { Name: "Alone" });
      const sees = async (ctx: OrgContext) => {
        const query = { viewId: `all-${apiName.toLowerCase()}`, page: 1, perPage: 50 as const };
        return (await getRecordService(ctx).list(apiName, query)).records.map((row) => row.id);
      };
      expect(await sees(as("founder"))).toEqual([id]);
      expect(await sees(as("outsider"))).toEqual([]);
      await failure(getRecordService(as("outsider")).get(apiName, id));
      await failure(getRecordService(as("outsider")).create(apiName, { Name: "Other" }));
      expect(
        (await getAccessSnapshot(as("outsider"))).teamModules?.get(apiName)?.profile,
      ).toBeNull();
    }
  });

  it("keeps the e-mail templates of the module among its people", async () => {
    const { id } = await getTemplateStore(as("founder")).create({
      ...{ name: "Zqletter", module, subject: "S", bodyHtml: "<p>x</p>", status: "active" },
      ...{ folderId: null, attachmentIds: [] },
    });
    await getTemplateStore(as("founder")).setSharing(id, { visibility: "public", shares: [] });
    const names = async (who: keyof typeof people) =>
      (await getTemplateStore(as(who)).list()).map(({ name }) => name);
    expect(await names("founder")).toContain("Zqletter");
    expect(await names("outsider")).not.toContain("Zqletter");
    expect((await failure(getTemplateStore(as("outsider")).get(id))).code).toBe("not_found");
  });

  it("keeps the usage of its blueprints to those who set it up, also of deleted ones", async () => {
    await addTestFields(org.ctx, module, [
      {
        ...{ ...fieldBase, label: "Zqstate", apiName: "Zqstate", dataType: "picklist" },
        picklist: ["Open", "Closed"].map((value) => ({ displayValue: value, storedValue: value })),
      } as NewField,
    ]);
    const setup = getBlueprintSetup();
    const { id, revision } = await setup.create(as("founder"), {
      ...{ name: "Zqflow", description: "", module, field: "Zqstate" },
      ...{ criteria: null, continuous: false },
    });
    const from = {
      ...{ name: "Close", color: "blue", description: "", common: false },
      x: 0,
      y: 0,
    };
    await setup.publish(as("founder"), id, revision, {
      head: { name: "Zqflow", description: "" },
      definition: {
        ...{ criteria: null, continuous: false },
        states: ["Open", "Closed"].map((value) => ({ value, x: 0, y: 0 })),
        transitions: [
          {
            ...{ ...from, id: "close", fromAll: false, from: ["Open"], to: "Closed" },
            ...{ before: { owners: [{ kind: "record_owner" }], criteria: null } },
            ...{ during: [], after: [] },
          },
        ],
      },
    });
    await getRecordService(as("founder")).create(module, { Name: "Zqrow", Zqstate: "Open" });
    const refused = async () => {
      expect(JSON.stringify(await setup.usage(as("outsider")))).not.toContain("Zqflow");
      expect(JSON.stringify(await setup.usageModules(as("outsider")))).not.toContain(module);
      const error = await failure(setup.usageRecords(as("outsider"), id));
      expect(error.code).toBe("not_found");
    };
    const { active } = await setup.usageRecords(as("founder"), id);
    expect(active.rows).toMatchObject([{ name: "Zqrow", state: "Open" }]);
    await refused();
    await setup.remove(as("founder"), id);
    expect((await setup.usage(as("founder"))).find((item) => item.id === id)).toMatchObject({
      ...{ name: "Zqflow", deleted: true, entered: 1 },
    });
    await refused();
  });

  it("keeps its masks to those who set it up", async () => {
    const mask = { style: "full" as const, count: null, profiles: [] };
    const save = async (who: keyof typeof people, fields: MaskingInput["fields"]) => {
      const { exits, templates, revision } = await maskingSettings(as(who));
      return saveMaskingSettings(as(who), { enabled: false, exits, templates, fields }, revision);
    };
    const listed = async (who: keyof typeof people) =>
      (await maskableModules(as(who))).map((one) => one.module);
    expect(await listed("founder")).toContain(module);
    expect(await listed("outsider")).not.toContain(module);
    const { settings } = await save("founder", { [module]: { Zqpay: mask } });
    expect(Object.keys(settings.fields)).toEqual([module]);
    expect((await maskingSettings(as("outsider"))).fields).toEqual({});
    // Neither what they name of it nor what they leave out reaches the module.
    const theirs = await save("outsider", { [module]: {}, Leads: { Phone: mask } });
    expect(Object.keys(theirs.settings.fields)).toEqual(["Leads"]);
    const { fields } = await maskingSettings(as("founder"));
    expect(Object.keys(fields).sort()).toEqual([module, "Leads"].sort());
    expect(Object.keys(fields[module] ?? {})).toEqual(["Zqpay"]);
  });

  it("shares none of its records one by one, whoever asks", async () => {
    const { id } = await getRecordService(as("founder")).create(module, { Name: "Zqalone" });
    for (const ctx of [as("founder"), org.ctx]) {
      const { sharing } = getRecordService(ctx);
      expect(await sharing.info(module, id)).toMatchObject({ refusal: "module", share: null });
      const everyone = { type: "public" as const, level: "read" as const, revision: null };
      expect((await failure(sharing.save(module, id, everyone))).code).toBe("permission_denied");
    }
  });

  it("gives nobody more than its own profile says, whatever else a record is given to", async () => {
    const levels = async (ctx: OrgContext) =>
      createRecordAccessChecker(
        await getAccessSnapshot(ctx),
        ...([undefined, undefined, () => true, undefined, undefined] as const),
        () => "read_write_delete",
      ).level(module, { id: "1", Owner: people.founder.userId });
    expect(await levels(as("outsider"))).toBe("none");
    await setTeamMembers(org.ctx, module, [people.outsider.userId], "participant");
    expect(await levels(as("outsider"))).toBe("none");
    await setTeamMembers(org.ctx, module, [people.outsider.userId], "member");
    expect(await levels(as("outsider"))).toBe("read");
    await removeTeamMember(org.ctx, module, people.outsider.userId);
    expect(await levels(as("outsider"))).toBe("none");
  });
});
