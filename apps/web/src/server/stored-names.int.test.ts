import path from "node:path";
import { requireOrgContext, savePersonalNames, savePersonalProfile, withOrg } from "@crm/core";
import { findNode, userNode } from "@crm/core/forecasts/tree";
import { createTestOrganization, installTestApps } from "@crm/core/testing";
import { sql } from "@crm/db";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { exportReport, saveReport } from "@/lib/definitions/actions";
import { getRecordService } from "@/lib/records";
import { exportCommissions } from "@/modules/incentives/actions";
import { loadAuditLogAction } from "@/modules/settings-security/actions";
import { forecasts } from "./forecasts/service";
import { incentives } from "./incentives";
import { toolContext } from "./mcp/tool";

/** Who is signed in where a server action is called. */
const session = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => session.headers }));

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const APP = path.resolve(__dirname, "../app/crm");

type Organization = Awaited<ReturnType<typeof createTestOrganization>>;
let org: Organization;
let contactId: string;

async function read(
  file: string,
  sentBy: "page" | "program",
  params: Record<string, string> = {},
): Promise<string> {
  const route = await import(/* @vite-ignore */ path.join(APP, file, "route.ts"));
  const headers = new Headers(org.admin.headers);
  headers.set("X-CRM-ORG", org.ctx.orgSlug);
  if (sentBy === "page") headers.set("Sec-Fetch-Site", "same-origin");
  const response: Response = await route.GET(new Request(`${origin}/crm/x`, { headers }), {
    params: Promise.resolve(params),
  });
  expect(response.status).toBe(200);
  return response.text();
}

beforeAll(async () => {
  org = await createTestOrganization();
  await installTestApps(org.ctx, "incentives");
  await savePersonalProfile(org.ctx.userId, { firstName: "Ayşe", lastName: "Yılmaz" }, "UTC");
  const contact = await getRecordService(org.ctx).create("Contacts", {
    First_Name: "Işık",
    Last_Name: "Çelik",
  });
  contactId = contact.id;
  await savePersonalNames(org.ctx.userId, {
    nameOrder: "last-first-salutation",
    nameSort: null,
  });
  session.headers = new Headers(org.admin.headers);
});

describe("the order a person chose for names", () => {
  it("holds for the pages, while a program gets the names as they are stored", async () => {
    const params = { module: "Contacts", recordId: contactId };
    expect(await read("v2.2/[module]/[recordId]", "page", params)).toContain('"Çelik Işık"');
    const told = await read("v2.2/[module]/[recordId]", "program", params);
    expect(told).toContain('"Işık Çelik"');
    expect(told).not.toContain("Çelik Işık");
    expect(await read("v9/settings/member_access", "page")).toContain("Yılmaz Ayşe");
    expect(await read("v9/settings/member_access", "program")).toContain("Ayşe Yılmaz");
  });

  it("changes no name in the files of the audit log and the commissions", async () => {
    const reader = await requireOrgContext(org.admin.headers, org.ctx.orgSlug);
    const { orgSlug } = org.ctx;
    const names = async (forFile?: boolean) =>
      new Set(
        (await loadAuditLogAction(orgSlug, {}, null, forFile)).entries.map((e) => e.actorName),
      );
    expect(await names()).toEqual(new Set(["Yılmaz Ayşe", "System"]));
    expect(await names(true)).toEqual(new Set(["Ayşe Yılmaz", "System"]));

    await withOrg(reader, async (tx) => {
      const { rows } = await tx.execute(sql`INSERT INTO incentive_plans
          (organization_id, name, code, config, from_day, to_day, created_by, updated_by)
        VALUES (${reader.orgId}, 'Plan', 'P', ${JSON.stringify({ event: { module: "Contacts" } })}::jsonb,
          '2026-01-01', '2026-12-31', ${reader.userId}, ${reader.userId}) RETURNING id`);
      await tx.execute(sql`INSERT INTO incentive_commissions (organization_id, plan_id,
          recipient_kind, recipient_id, source_key, module, record_id, event_day, base, earned,
          detail, state)
        VALUES (${reader.orgId}, ${rows[0]?.id}, 'user', ${reader.userId}, ${`record:${contactId}`},
          'Contacts', ${contactId}, '2026-06-01', 100, 5, '{}', 'approved')`);
    });
    const shown = await incentives().commissions(reader, { who: "me" });
    expect(shown.rows[0]?.recipient.name).toBe("Yılmaz Ayşe");
    const file = await exportCommissions(orgSlug, { who: "me" });
    expect(file.ok && file.value[0]?.recipient.name).toBe("Ayşe Yılmaz");
  });

  it("changes no name in the file of a report and in what an MCP client reads", async () => {
    const runtime = new URL(process.env.DATABASE_URL ?? "");
    runtime.username = "crm_app";
    runtime.password = "test-runtime";
    vi.stubEnv("CRM_DATABASE_URL", runtime.toString());
    const { orgSlug } = org.ctx;
    const saved = await saveReport(
      orgSlug,
      {
        name: "Contacts",
        description: "",
        module: "Contacts",
        columns: ["Last_Name", "Owner"],
        criteria: null,
        grouping: [],
        aggregates: [],
        sort: null,
        folder: "",
      },
      { idempotencyKey: "names" },
    );
    if (!saved.ok) throw new Error(saved.error.code);
    const file = JSON.stringify(await exportReport(orgSlug, saved.value.id));
    expect(file).toContain("Ayşe Yılmaz");
    expect(file).not.toContain("Yılmaz Ayşe");
    const reader = await requireOrgContext(org.admin.headers, orgSlug);
    expect((await toolContext(reader).names()).get(reader.userId)).toBe("Ayşe Yılmaz");
  });

  it("changes no name in a forecast, which is saved as a file from the page itself", async () => {
    const reader = await requireOrgContext(org.admin.headers, org.ctx.orgSlug);
    await forecasts().saveSettings(reader, {
      model: "top_down",
      revenueField: "Amount",
      quantity: true,
      categories: {},
      stages: {},
    });
    const id = await forecasts().create(reader, {
      name: "Sales",
      measure: "revenue",
      unit: "period",
      year: new Date().getUTCFullYear() + 1,
      number: 5,
      criteria: null,
      targets: {},
    });
    const { forecast } = await forecasts().get(reader, id);
    expect(findNode(forecast.tree, userNode(reader.userId))?.name).toBe("Ayşe Yılmaz");
  });
});
