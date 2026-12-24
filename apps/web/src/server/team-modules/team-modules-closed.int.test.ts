import type { OrgContext } from "@crm/core";
import { cloneProfile, getProfile, listProfiles, updateProfile } from "@crm/core/access";
import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import type { DashboardComponent } from "@crm/core/dashboards";
import { listDeletions, noteDeletions } from "@crm/core/data-admin";
import { Incentives } from "@crm/core/incentives";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mutateTagCatalogueAction } from "@/app/crm/[orgSlug]/tags/actions";
import { getCustomizationService } from "@/lib/customization";
import { dashboardPort, findDashboard } from "@/lib/dashboards/dashboards";
import { definitionPorts } from "@/lib/definitions/ports";
import { getKioskSetup } from "@/lib/kiosks";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordService, getTagService } from "@/lib/records";
import { loadPlaceFields } from "@/modules/ui-builder/actions";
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
    const today = new Date().toISOString().slice(0, 10);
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
});
