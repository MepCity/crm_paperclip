import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as admin from "../../../access";
import { CustomizationService } from "../../../customization/service";
import { NotFoundError } from "../../../errors";
import { withOrg } from "../../../tenancy";
import type { OrgContext } from "../../../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../../../testing";
import { createRecordPersistence, installRecordPersistence } from "../../persistence";
import type { WriterInput } from "../../persistence/crash-probe/writer";
import { createFixtureRecordService } from "../index";
import { fixtureCustomizationPort } from "../metadata-projection";
import { forgetRecordStoresForTests } from "../open-store";
import { type MadeModuleOptions, MadeModuleService, madeStepsInDatabase } from "./index";

let db: Database;
let appUrl: string;

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  appUrl = url.toString();
  db = createDb(appUrl);
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
beforeEach(() => forgetRecordStoresForTests());
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});

const service = (ctx: OrgContext, options: Partial<MadeModuleOptions> = {}) =>
  new MadeModuleService(ctx, {
    steps: madeStepsInDatabase,
    access: admin.getAccessSnapshot,
    builtInNames: new Map([["Leads", ["Lead", "Leads", "Müşteri Adayı", "Müşteri Adayları"]]]),
    ...options,
  });
const all = { viewId: "all-custommodule1", page: 1, perPage: 10 };
const records = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { access: () => admin.getAccessSnapshot(ctx) });
const projects = (profileIds: readonly string[] = []) => ({
  singular: "Project",
  plural: "Projects",
  profileIds,
});
const standardOf = async (ctx: OrgContext) =>
  (await admin.profileChoices(ctx)).find((profile) => profile.kind === "standard")?.id ?? "";
/** The context of the next request: it carries the current version of the rights. */
const fresh = ({ accessVersion: _old, ...ctx }: OrgContext): OrgContext => ctx;

async function writer(input: Omit<WriterInput, "url" | "names">) {
  const child: ChildProcess = spawn(
    process.execPath,
    [
      createRequire(import.meta.url).resolve("tsx/cli"),
      fileURLToPath(new URL("../../persistence/crash-probe/writer.ts", import.meta.url)),
      JSON.stringify({ ...input, names: [], url: appUrl }),
    ],
    { env: process.env, stdio: ["pipe", "pipe", "inherit"] },
  );
  if (!child.stdout) throw new Error("The writer has no output.");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ended = once(child, "exit");
  if ((await lines.next()).value !== "ready") throw new Error("The writer did not start.");
  return async (): Promise<string[] | undefined> => {
    child.stdin?.write("go\n");
    const answer = await lines.next();
    await ended;
    return answer.done ? undefined : JSON.parse(answer.value);
  };
}

describe("made modules in the database", () => {
  it("keeps a module, its records and its names across a restart", async () => {
    const { ctx } = await createTestOrganization();
    const made = await service(ctx).create(projects());
    const created = await records(ctx).create(made.apiName, { Name: "Bridge" });
    await records(ctx).delete(made.apiName, [created.id]);
    const kept = await records(ctx).create(made.apiName, { Name: "Tunnel" });
    forgetRecordStoresForTests();
    expect(await service(ctx).list()).toEqual([made]);
    expect((await records(ctx).get(made.apiName, kept.id)).fields.Name).toBe("Tunnel");
    expect((await records(ctx).getModule(made.apiName)).pluralLabel).toBe("Projects");
    // Ids go on where they stopped, so nothing deleted shares one.
    const next = await records(ctx).create(made.apiName, { Name: "Road" });
    expect(BigInt(next.id)).toBeGreaterThan(BigInt(kept.id));
  });

  it("keeps a made module address and its record values across retire, restart and restore", async () => {
    const { ctx } = await createTestOrganization();
    const { apiName: module } = await service(ctx).create(projects());
    const change = new CustomizationService(fresh(ctx), fixtureCustomizationPort(), true);
    const store = records(fresh(ctx));
    const { revision } = await store.getModuleProjection(module);
    const created = await change.execute(
      module,
      {
        expectedRevision: revision,
        command: {
          type: "field.create",
          placed: true,
          field: {
            apiName: "Site",
            label: "Project site",
            dataType: "address",
            readOnly: false,
            required: false,
            unique: false,
            massUpdate: false,
            views: { view: true, create: true, edit: true, quickCreate: false },
          },
        },
      },
      ["field.create"],
    );
    const value = { Name: "Bridge", Site_City: "Ankara", Site_Coordinates_Latitude: 39.92 };
    const record = await store.create(module, value);
    const projection = await store.getModuleProjection(module);
    const fieldId = projection.fields.find(({ apiName }) => apiName === "Site")?.id ?? "";
    const retired = await change.execute(
      module,
      {
        expectedRevision: created.revision,
        command: { type: "field.retire", fieldId },
      },
      ["field.retire"],
    );
    forgetRecordStoresForTests();
    const reopened = records(fresh(ctx));
    expect((await reopened.get(module, record.id)).fields).not.toHaveProperty("Site_City");
    await change.execute(
      module,
      {
        expectedRevision: retired.revision,
        command: { type: "field.restore", fieldId },
      },
      ["field.restore"],
    );
    forgetRecordStoresForTests();
    expect((await records(fresh(ctx)).get(module, record.id)).fields).toMatchObject(value);
  });

  it("gives rights to the chosen profiles only", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addAccessTestMember(ctx);
    const open = await service(ctx).create(projects([await standardOf(ctx)]));
    const closed = await service(ctx).create({
      singular: "Secret",
      plural: "Secrets",
      profileIds: [],
    });
    const theirs = records(fresh(member.ctx));
    const own = await theirs.create(open.apiName, { Name: "Mine" });
    expect((await theirs.list(open.apiName, all)).records.map((record) => record.id)).toEqual([
      own.id,
    ]);
    const secret = await records(fresh(ctx)).create(closed.apiName, { Name: "Hidden" });
    await expect(theirs.get(closed.apiName, secret.id)).rejects.toThrow();
    // The routes ask the profile before a record is written, as for every module.
    const rights = await admin.getAccessSnapshot(fresh(member.ctx));
    for (const action of ["view", "create", "edit", "delete"] as const) {
      expect(admin.can(rights, closed.apiName, action)).toBe(false);
      expect(admin.can(rights, open.apiName, action)).toBe(true);
    }
    // A profile that locks records does so in the new module as well.
    expect(rights.permissions.tools.lock).toContain(open.apiName);
    expect(rights.permissions.tools.lock).not.toContain(closed.apiName);
    // Records of others are private until somebody shares the module.
    const others = await records(fresh(ctx)).create(open.apiName, { Name: "Not theirs" });
    await expect(theirs.get(open.apiName, others.id)).rejects.toBeInstanceOf(NotFoundError);
    const defaults = await admin.getModuleDefaults(fresh(ctx));
    expect(defaults.filter((row) => row.module.startsWith("CustomModule"))).toEqual([
      { module: open.apiName, level: "private" },
      { module: closed.apiName, level: "private" },
    ]);
    await expect(service(fresh(member.ctx)).create(projects())).rejects.toMatchObject({
      code: "permission_denied",
    });
  });

  it("is unknown to every other organization", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: other } = await createTestOrganization();
    const made = await service(ctx).create(projects());
    const record = await records(ctx).create(made.apiName, { Name: "Ours" });
    const theirs = records(other);
    expect(await service(other).list()).toEqual([]);
    for (const attempt of [
      () => theirs.getModule(made.apiName),
      () => theirs.list(made.apiName, all),
      () => theirs.get(made.apiName, record.id),
      () => theirs.create(made.apiName, { Name: "Break in" }),
      () => theirs.search({ text: "Ours", modules: [made.apiName] }),
      () =>
        admin.createSharingRule(other, {
          module: made.apiName,
          name: "x",
          sourceKind: "role",
          sourceId: crypto.randomUUID(),
          targetKind: "role",
          targetId: crypto.randomUUID(),
          level: "read",
        }),
      () =>
        admin.putModuleDefaults(other, { defaults: [{ module: made.apiName, level: "private" }] }),
    ])
      await expect(attempt()).rejects.toBeInstanceOf(NotFoundError);
    // The same number means something else there.
    const own = await service(other).create({ singular: "Boat", plural: "Boats", profileIds: [] });
    expect(own.apiName).toBe(made.apiName);
    expect((await theirs.list(own.apiName, all)).records).toEqual([]);
  });

  it("gives one module when two administrators use one name at once", async () => {
    const { ctx } = await createTestOrganization();
    const both = await Promise.allSettled([
      service(ctx).create(projects()),
      service(ctx).create({ singular: "PROJECT", plural: "projects", profileIds: [] }),
    ]);
    expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await service(ctx).list()).toHaveLength(1);
  });

  it("gives one module when two processes use one name at once", async () => {
    const { ctx } = await createTestOrganization();
    await service(ctx).list();
    const module = { singular: "Project", plural: "Projects", profileIds: [] };
    const processes = await Promise.all([writer({ ctx, module }), writer({ ctx, module })]);
    const answers = (await Promise.all(processes.map((run) => run()))).flat().sort();
    expect(answers).toEqual(["CustomModule1", "moduleNameTaken"]);
    forgetRecordStoresForTests();
    expect(await service(ctx).list()).toHaveLength(1);
  });

  it("finishes the rights after a crash behind the commit", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addAccessTestMember(ctx);
    await service(ctx).list();
    const module = { singular: "Project", plural: "Projects", profileIds: [await standardOf(ctx)] };
    const run = await writer({ ctx, module, crash: "module-stored" });
    expect(await run()).toBeUndefined();
    forgetRecordStoresForTests();
    const [made] = await service(fresh(member.ctx)).list();
    expect(made?.plural).toBe("Projects");
    const record = await records(fresh(member.ctx)).create("CustomModule1", { Name: "Works" });
    expect(record.id).toBeTruthy();
  });

  it("keeps the module when its rights fail and tries again", async () => {
    const { ctx } = await createTestOrganization();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const access = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(undefined);
    const flaky = service(ctx, { steps: { ...madeStepsInDatabase, access } });
    await flaky.create(projects());
    expect(await flaky.list()).toHaveLength(1);
    await flaky.list();
    expect(access).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it("deletes a module with its settings, also after a crash behind the commit", async () => {
    const { ctx } = await createTestOrganization();
    const made = await service(ctx).create(projects([await standardOf(ctx)]));
    const other = await service(ctx).create({ singular: "Boat", plural: "Boats", profileIds: [] });
    await records(ctx).create(made.apiName, { Name: "Bridge" });
    const name = made.apiName;
    await withOrg(ctx, async (tx) => {
      for (const module of [name, other.apiName]) {
        await tx.execute(sql`INSERT INTO workflow_rules (organization_id, module, name, position,
          trigger, branches, created_by, updated_by)
          VALUES (${ctx.orgId}, ${module}, 'Rule', 1, '{}', '[]', 'x', 'x')`);
        await tx.execute(sql`INSERT INTO report_definitions (organization_id, module, name,
          description, columns, idempotency_key, created_by, updated_by)
          VALUES (${ctx.orgId}, ${module}, 'Report', '', '[]', ${module}, 'x', 'x')`);
        await tx.execute(sql`INSERT INTO custom_links (organization_id, module, name, url, encoding,
          profile_ids, created_by, updated_by) VALUES (${ctx.orgId}, ${module}, 'Link',
          'https://example.com', 'UTF-8', ARRAY[${ctx.userId}]::uuid[], ${ctx.userId}, ${ctx.userId})`);
        await tx.execute(sql`INSERT INTO custom_buttons (organization_id, module, name, action, url,
          encoding, place, profile_ids, created_by, updated_by) VALUES (${ctx.orgId}, ${module},
          'Button', 'url', 'https://example.com', 'UTF-8', 'row', ARRAY[${ctx.userId}]::uuid[],
          ${ctx.userId}, ${ctx.userId})`);
        await tx.execute(sql`WITH kiosk AS (
            INSERT INTO kiosks (organization_id, name, name_key, api_name, created_by, updated_by)
            VALUES (${ctx.orgId}, ${module}, ${module}, ${module}, 'x', 'x') RETURNING id)
          INSERT INTO kiosk_places (organization_id, kiosk_id, kind, target, title, created_by)
          SELECT ${ctx.orgId}, kiosk.id, 'button', b.id::text, ${module}, 'x'
          FROM kiosk, custom_buttons b
          WHERE b.organization_id = ${ctx.orgId} AND b.module = ${module}`);
      }
      for (const module of [name, other.apiName])
        await tx.execute(sql`INSERT INTO wizards (organization_id, module, name, layout_id,
          definition, created_by, updated_by)
          VALUES (${ctx.orgId}, ${module}, 'Steps', 'x', '{}', ${ctx.userId}, ${ctx.userId})`);
      for (const module of [name, other.apiName])
        await tx.execute(sql`WITH macro AS (
            INSERT INTO macros (organization_id, module, name, actions, visibility, created_by)
            VALUES (${ctx.orgId}, ${module}, 'Macro', '[]', 'public', ${ctx.userId}) RETURNING id)
          INSERT INTO macro_runs (organization_id, macro_id, macro_name, module, actions, run_by,
            lent_by, status) SELECT ${ctx.orgId}, id, 'Macro', ${module}, '[]', ${ctx.userId},
            ${ctx.userId}, 'done' FROM macro`);
      await tx.execute(sql`INSERT INTO dashboards (organization_id, name, description, access,
        components, idempotency_key, created_by, updated_by)
        VALUES (${ctx.orgId}, 'Board', '', 'everyone',
          ${JSON.stringify([
            { id: "a", module: name },
            { id: "b", module: other.apiName },
          ])}::jsonb, 'board', 'x', 'x')`);
      for (const module of [name, other.apiName])
        await tx.execute(sql`INSERT INTO deleted_dashboard_components (organization_id,
          dashboard_id, component, deleted_by) SELECT organization_id, id,
          ${JSON.stringify({ id: "c", module })}::jsonb, 'x' FROM dashboards
          WHERE organization_id = ${ctx.orgId}`);
      await tx.execute(sql`INSERT INTO work_queue_views (organization_id, created_by, name, access,
        queues) VALUES (${ctx.orgId}, 'x', 'Day', 'only_me',
          ${JSON.stringify([
            { id: "a", name: "A", module: name, viewId: "1" },
            { id: "b", name: "B", module: other.apiName, viewId: "1" },
          ])}::jsonb)`);
    });
    expect(await service(ctx).deletion(name)).toMatchObject({
      records: 1,
      workflowRules: 1,
      savedActions: 0,
      connectedWorkflows: 0,
      wizards: 1,
      reports: 1,
      dashboardComponents: 1,
      pointers: [],
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cleanup = vi.fn().mockRejectedValue(new Error("down"));
    await service(ctx, { steps: { ...madeStepsInDatabase, cleanup } }).delete(name);
    log.mockRestore();
    forgetRecordStoresForTests();
    expect((await service(ctx).list()).map(({ apiName }) => apiName)).toEqual([other.apiName]);
    const left = await withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`SELECT
        (SELECT json_agg(module) FROM workflow_rules
          WHERE organization_id = ${ctx.orgId} AND name <> 'Big Deal Rule') AS rules,
        (SELECT json_agg(module) FROM custom_links
          WHERE organization_id = ${ctx.orgId}) AS links,
        (SELECT json_agg(module) FROM custom_buttons
          WHERE organization_id = ${ctx.orgId}) AS buttons,
        (SELECT json_agg(title) FROM kiosk_places
          WHERE organization_id = ${ctx.orgId}) AS places,
        (SELECT json_agg(module) FROM wizards
          WHERE organization_id = ${ctx.orgId}) AS wizards,
        (SELECT json_agg(module) FROM macros
          WHERE organization_id = ${ctx.orgId}) AS macros,
        (SELECT json_agg(module) FROM macro_runs
          WHERE organization_id = ${ctx.orgId}) AS macro_runs,
        (SELECT json_agg(module) FROM report_definitions
          WHERE organization_id = ${ctx.orgId} AND deleted_at IS NULL) AS reports,
        (SELECT components FROM dashboards WHERE organization_id = ${ctx.orgId}) AS parts,
        (SELECT json_agg(component->>'module') FROM deleted_dashboard_components
          WHERE organization_id = ${ctx.orgId}) AS trash,
        (SELECT queues FROM work_queue_views WHERE organization_id = ${ctx.orgId}) AS queues`);
      return rows[0];
    });
    expect(left).toMatchObject({
      rules: [other.apiName],
      links: [other.apiName],
      buttons: [other.apiName],
      places: [other.apiName],
      wizards: [other.apiName],
      macros: [other.apiName],
      macro_runs: [other.apiName],
      reports: [other.apiName],
      parts: [{ id: "b" }],
      trash: [other.apiName],
      queues: [{ id: "b" }],
    });
    const member = await addAccessTestMember(ctx);
    expect(admin.can(await admin.getAccessSnapshot(fresh(member.ctx)), name, "view")).toBe(false);
    const defaults = await admin.getModuleDefaults(fresh(ctx));
    expect(defaults.map((row) => row.module)).not.toContain(name);
    await expect(records(ctx).list(name, all)).rejects.toBeInstanceOf(NotFoundError);
  });
});
