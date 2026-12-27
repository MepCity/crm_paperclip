import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { InMemoryCustomizationAdapter } from "../../core/src/customization/memory";
import { dashboardInput } from "../../core/src/dashboards/contract-suite";
import {
  context,
  definitionContract,
  otherContext,
  reportInput,
  unwrap,
} from "../../core/src/definitions/contract-suite";
import { categoryPath, type ReportCategory } from "../../core/src/definitions/report-categories";
import { recordCountPath } from "../../core/src/definitions/report-relations";
import { createDefinitionPorts } from "../../core/src/definitions/service";
import { JobCatalog, PostgresJobQueue } from "../../core/src/jobs";
import { fixtureMetadataBaselines } from "../../core/src/records/fixture/metadata-projection";
import {
  createReportScheduleStore,
  reportScheduleJobDefinitions,
} from "../../core/src/report-schedules";
import { createTestOrganization, markOrganizationAddressVerified } from "../../core/src/testing";
import { createPostgresDashboardRepository } from "./dashboards";
import { createPostgresDefinitionRepository } from "./definitions";
import { createTenantDatabase, definitionTableContracts } from "./tenancy";

let admin: pg.Client;
let pool: pg.Pool;
let db: Awaited<ReturnType<typeof createTenantDatabase>>;
beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
  db = await createTenantDatabase(pool, []);
});
afterAll(async () => {
  await pool?.end();
  await admin?.end();
});
const setup = async () => {
  await admin.query(
    "truncate report_definitions,report_user_state,report_charts,assignment_shells,mail_sender_settings,organization_email_addresses,dashboards,dashboard_user_state,deleted_dashboard_components",
  );
  return {
    repository: createPostgresDefinitionRepository(db),
    customization: new InMemoryCustomizationAdapter(fixtureMetadataBaselines()),
    canManageReports: async () => false,
  };
};
definitionContract("Postgres runtime role", setup);
it("serializes concurrent retries and report CAS without lost updates", async () => {
  const p = createDefinitionPorts(await setup());
  const results = await Promise.all(
    [1, 2].map(() => p.reports.create(context, reportInput, { idempotencyKey: "race" })),
  );
  if (!results[0] || !results[1]) throw new Error("Missing concurrent result");
  const row = unwrap(results[0]);
  expect(unwrap(results[1])).toEqual(row);
  const changed = await Promise.all(
    ["First", "Second"].map((name) =>
      p.reports.update(context, { ...reportInput, id: row.id, name }, { expectedRevision: 1 }),
    ),
  );
  expect(changed.filter((r) => r.ok)).toHaveLength(1);
  expect(changed.filter((r) => !r.ok)).toEqual([{ ok: false, error: { code: "conflict" } }]);
  expect(unwrap(await p.reports.get(context, row.id)).revision).toBe(2);
});
it("persists across adapter reconstruction", async () => {
  const deps = await setup();
  const p = createDefinitionPorts(deps);
  const r = unwrap(
    await p.reports.create(
      context,
      {
        ...reportInput,
        quickViewId: "my-leads",
        grouping: [{ field: "Created_Time", unit: "calendar_quarter", direction: "asc" }],
        aggregates: [{ field: "Last_Name", function: "unique" }],
      },
      { idempotencyKey: "durable" },
    ),
  );
  const reconstructed = createDefinitionPorts({
    ...deps,
    repository: createPostgresDefinitionRepository(await createTenantDatabase(pool, [])),
  });
  expect(unwrap(await reconstructed.reports.get(context, r.id))).toEqual(r);
  expect(r.quickViewId).toBe("my-leads");
  const cleared = unwrap(
    await reconstructed.reports.update(
      context,
      { ...reportInput, id: r.id },
      {
        expectedRevision: r.revision,
      },
    ),
  );
  expect(cleared).not.toHaveProperty("quickViewId");
});
it("RLS independently prevents cross-tenant reads/writes and missing-context access on every table", async () => {
  const p = createDefinitionPorts(await setup());
  unwrap(await p.reports.create(context, reportInput, { idempotencyKey: "rls" }));
  unwrap(
    await p.automation.createAssignmentShell(
      context,
      { module: "Leads", name: "RLS", description: "" },
      { idempotencyKey: "rls" },
    ),
  );
  unwrap(
    await p.organizationAddresses.add(
      context,
      { displayName: "RLS", address: "rls@example.test" },
      { idempotencyKey: "rls" },
    ),
  );
  unwrap(await p.reports.setFavorite(context, "rls", true));
  const grouping = { field: "Lead_Source", direction: "asc" } as const;
  unwrap(
    await p.reports.setChart(
      context,
      { id: "rls", builtIn: { module: "Leads" } },
      { type: "bar", measure: { function: "count" }, grouping, order: "group", limit: null },
    ),
  );
  const dashboards = createPostgresDashboardRepository(db);
  const { id: dashboardId } = await dashboards.create(context, dashboardInput, "rls");
  await db.withOrg(context, (tx) =>
    tx.query(
      "insert into deleted_dashboard_components (organization_id,dashboard_id,component,deleted_by) values ($1,$2,'{}','actor')",
      [context.orgId, dashboardId],
    ),
  );
  await dashboards.setState(context, "rls", { favorite: true });
  for (const { name } of definitionTableContracts) {
    expect((await pool.query(`select * from ${name}`)).rows).toEqual([]);
    expect(
      (await db.withOrg(otherContext, (tx) => tx.query(`select * from ${name}`))).rows,
    ).toEqual([]);
    expect((await db.withOrg(context, (tx) => tx.query(`select * from ${name}`))).rowCount).toBe(1);
    await expect(
      db.withOrg(otherContext, (tx) =>
        tx.query(`insert into ${name} select * from ${name} where organization_id=$1`, [
          context.orgId,
        ]),
      ),
    ).resolves.toMatchObject({ rowCount: 0 });
    const insert =
      name === "report_definitions"
        ? "(organization_id,name,description,module,columns,idempotency_key,created_by,updated_by) values ($1,'bad','','Leads','[]','bad','actor','actor')"
        : name === "assignment_shells"
          ? "(organization_id,module,name,description,idempotency_key) values ($1,'Leads','bad','','bad')"
          : name === "report_user_state"
            ? "(organization_id,user_id,report_id) values ($1,'actor','bad')"
            : name === "report_charts"
              ? "(organization_id,report_id,chart,updated_by) values ($1,'bad','{}','actor')"
              : name === "dashboards"
                ? "(organization_id,name,description,access,components,idempotency_key,created_by,updated_by) values ($1,'bad','','private','[]','bad','actor','actor')"
                : name === "dashboard_user_state"
                  ? "(organization_id,user_id,dashboard_id) values ($1,'actor','bad')"
                  : name === "deleted_dashboard_components"
                    ? "(organization_id,dashboard_id,component,deleted_by) values ($1,uuidv7(),'{}','actor')"
                    : "(organization_id,display_name,address_normalized,idempotency_key,created_by) values ($1,'bad','bad@example.test','bad','actor')";
    await expect(
      db.withOrg(otherContext, (tx) => tx.query(`insert into ${name} ${insert}`, [context.orgId])),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      pool.query(`insert into ${name} ${insert}`, [context.orgId]),
    ).rejects.toMatchObject({ code: "42501" });
    await admin.query("begin");
    try {
      await admin.query("set local role crm_auth");
      await expect(admin.query(`select * from ${name}`)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await admin.query("rollback");
    }
  }
  expect(
    (await db.withOrg(otherContext, (tx) => tx.query("update report_definitions set name='bad'")))
      .rowCount,
  ).toBe(0);
  await expect(
    db.withOrg(context, (tx) => tx.query("update assignment_shells set enabled=true")),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    db.withOrg(context, (tx) =>
      tx.query("update organization_email_addresses set status='verified'"),
    ),
  ).rejects.toMatchObject({ code: "42501" });
});
it("reads effective verification through the restricted runtime role (A6-13)", async () => {
  const p = createDefinitionPorts(await setup());
  const { ctx } = await createTestOrganization();
  const profile = async (orgId: string) => {
    await admin.query(
      "insert into organizations (id, name, slug) values ($1, 'Mail', $2) on conflict do nothing",
      [orgId, `mail-${orgId}`],
    );
    const { rows } = await admin.query<{ id: string }>(
      `insert into access_profiles (organization_id, name, kind, permissions)
       values ($1, $2, 'custom', '{}') returning id`,
      [orgId, `Senders ${crypto.randomUUID()}`],
    );
    return rows[0]?.id as string;
  };
  const profileIds = [await profile(ctx.orgId)];
  const input = { displayName: "Support", address: "Support@Example.test", profileIds };
  // A profile of another organization is not known here.
  expect(
    await p.organizationAddresses.add(
      ctx,
      { ...input, profileIds: [...profileIds, await profile(otherContext.orgId)] },
      { idempotencyKey: "foreign" },
    ),
  ).toEqual({ ok: false, error: { code: "validation" } });
  const added = unwrap(await p.organizationAddresses.add(ctx, input, { idempotencyKey: "v" }));
  expect(added).toMatchObject({ status: "unverified", profileIds });
  // A stored flag alone does not make an address usable.
  await admin.query("update organization_email_addresses set status='verified' where id=$1", [
    added.id,
  ]);
  expect(unwrap(await p.organizationAddresses.list(ctx))).toEqual([added]);

  await markOrganizationAddressVerified(ctx.orgSlug, added.address);
  expect(unwrap(await p.organizationAddresses.list(ctx))).toEqual([
    { ...added, status: "verified" },
  ]);
  const statusSql = "select public.organization_mail_sender_usable($1) as usable";
  expect((await pool.query(statusSql, [added.id])).rows).toEqual([{ usable: false }]);
  expect((await db.withOrg(otherContext, (tx) => tx.query(statusSql, [added.id]))).rows).toEqual([
    { usable: false },
  ]);
  await expect(
    db.withOrg(ctx, (tx) => tx.query("select user_id from memberships")),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    db.withOrg(ctx, (tx) =>
      tx.query("update organization_email_addresses set status='unverified' where id=$1", [
        added.id,
      ]),
    ),
  ).rejects.toMatchObject({ code: "42501" });
});

it("stores report-local categories through create, tenant-scoped reopen, move and deletion", async () => {
  const deps = await setup();
  const { ctx } = await createTestOrganization();
  const ports = createDefinitionPorts(deps);
  const category: ReportCategory = {
    id: crypto.randomUUID(),
    kind: "picklist",
    source: "Lead_Source",
    name: "Source category",
    categories: [{ name: "Previous sources", values: ["Retired source"] }],
    defaultName: "Other",
    blankName: "Blank",
  };
  const path = categoryPath(category);
  const input = {
    ...reportInput,
    columns: [...reportInput.columns, path],
    categories: [category],
    grouping: [{ field: path, direction: "asc" }],
    aggregates: [{ field: recordCountPath("Leads"), function: "unique" }],
  } as const;
  const r = unwrap(await ports.reports.create(ctx, input, { idempotencyKey: "categories" }));
  const reconstructed = createDefinitionPorts({
    ...deps,
    repository: createPostgresDefinitionRepository(await createTenantDatabase(pool, [])),
  });
  expect(unwrap(await reconstructed.reports.get(ctx, r.id))).toMatchObject(input);
  const schedules = createReportScheduleStore({
    jobQueue: new PostgresJobQueue(new JobCatalog(reportScheduleJobDefinitions)),
  });
  expect(
    await schedules.save(ctx, r.id, {
      frequency: "daily",
      time: "12:00",
      recipients: ["reports@example.test"],
      active: false,
    }),
  ).toMatchObject({ reportId: r.id, active: false });
  expect(await schedules.get(otherContext, r.id)).toBeNull();

  expect(await reconstructed.reports.get(otherContext, r.id)).toEqual({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await reconstructed.reports.move(ctx, r.id, "Moved")).toEqual({
    ok: true,
    value: null,
  });
  expect(unwrap(await reconstructed.reports.get(ctx, r.id))).toMatchObject({
    ...input,
    folder: "Moved",
  });
  const cleared = unwrap(
    await reconstructed.reports.update(
      ctx,
      { ...reportInput, id: r.id },
      { expectedRevision: r.revision + 1 },
    ),
  );
  expect(cleared.columns).toEqual(reportInput.columns);
  expect(cleared).not.toHaveProperty("categories");
  expect(await schedules.get(ctx, r.id)).toMatchObject({ reportId: r.id });
  await schedules.remove(ctx, r.id);
});
