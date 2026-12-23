import { listAudit } from "@crm/core/audit-log";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import * as recordPermit from "@/app/crm/v2.1/[module]/[recordId]/actions/permit_threshold/route";
import * as entityScores from "@/app/crm/v2.1/[module]/[recordId]/Entity_Scores__s/route";
import * as modulePermit from "@/app/crm/v2.1/[module]/actions/permit_threshold/route";
import * as thresholdActive from "@/app/crm/v2.1/settings/automation/assignment_thresholds/[id]/actions/activate/route";
import * as threshold from "@/app/crm/v2.1/settings/automation/assignment_thresholds/[id]/route";
import * as thresholdStats from "@/app/crm/v2.1/settings/automation/assignment_thresholds/[id]/stats/route";
import * as thresholds from "@/app/crm/v2.1/settings/automation/assignment_thresholds/route";
import * as ruleActive from "@/app/crm/v2.1/settings/automation/scoring_rules/[id]/actions/activate/route";
import * as ruleClone from "@/app/crm/v2.1/settings/automation/scoring_rules/[id]/actions/clone/route";
import * as ruleRun from "@/app/crm/v2.1/settings/automation/scoring_rules/[id]/actions/run/route";
import * as rule from "@/app/crm/v2.1/settings/automation/scoring_rules/[id]/route";
import * as rules from "@/app/crm/v2.1/settings/automation/scoring_rules/route";
import * as recordRoute from "@/app/crm/v2.2/[module]/[recordId]/route";
import { getRecordService } from "@/lib/records";

const appOrigin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
type Handler = (request: Request, context: { params: Promise<never> }) => Promise<Response>;

const client =
  (headers: Headers, org: string) =>
  async (
    method: string,
    handler: unknown,
    path: string,
    params: Record<string, string> = {},
    body?: unknown,
  ) => {
    const own = new Headers(headers);
    own.set("X-CRM-ORG", org);
    own.set("Origin", appOrigin);
    const response = await (handler as Handler)(
      new Request(`${appOrigin}${path}`, {
        method,
        headers: own,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve(params as never) },
    );
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

const steel = {
  name: "Steel",
  description: "",
  module: "Leads",
  active: true,
  fieldRules: [
    {
      id: "a",
      criteria: { rows: [{ field: "Company", comparator: "equal", value: "Steel" }], pattern: "1" },
      points: 20,
    },
  ],
  signalRules: [],
};
const RULES = "/crm/v2.1/settings/automation/scoring_rules";
const LIMITS = "/crm/v2.1/settings/automation/assignment_thresholds";

describe("automation settings routes", () => {
  it("manages scoring rules, and nobody writes a score", async () => {
    const { ctx, admin } = await createTestOrganization();
    const call = client(admin.headers, ctx.orgSlug);
    const records = getRecordService(ctx);
    const old = await records.create("Leads", { Last_Name: "Old", Company: "Steel" });

    const created = await call("POST", rules.POST, RULES, {}, steel);
    expect(created.status).toBe(200);
    const { id, revision } = created.body.scoring_rule;
    const lead = await records.create("Leads", { Last_Name: "New", Company: "Steel" });
    const scores = await call(
      "GET",
      entityScores.GET,
      `/crm/v2.1/Leads/${lead.id}/Entity_Scores__s`,
      { module: "Leads", recordId: lead.id },
    );
    expect(scores.body.Entity_Scores__s).toEqual([
      expect.objectContaining({ Scoring_Rule: { id, name: "Steel", active: true }, Score: 20 }),
    ]);
    const write = await call(
      "PUT",
      recordRoute.PUT,
      `/crm/v2.2/Leads/${lead.id}`,
      { module: "Leads", recordId: lead.id },
      { data: [{ Score: 99 }] },
    );
    expect(write.status).toBeGreaterThanOrEqual(400);
    expect((await records.get("Leads", lead.id)).fields.Score).toBe(20);

    expect((await call("POST", ruleRun.POST, `${RULES}/${id}/actions/run`, { id })).status).toBe(
      200,
    );
    await expect
      .poll(async () => (await records.get("Leads", old.id)).fields.Score, { timeout: 10_000 })
      .toBe(20);

    const stale = await call("PUT", rule.PUT, `${RULES}/${id}`, { id }, { ...steel, revision: 99 });
    expect(stale.status).toBe(400);
    expect(stale.body.message).toBe("Somebody else changed this rule. Reload the page.");
    const missing = await call("PUT", rule.PUT, `${RULES}/${id}`, { id }, steel);
    expect(missing.status).toBe(400);
    const current = (await call("GET", rule.GET, `${RULES}/${id}`, { id })).body.scoring_rule;
    expect(current.revision).toBeGreaterThanOrEqual(revision);
    const changed = await call(
      "PUT",
      rule.PUT,
      `${RULES}/${id}`,
      { id },
      { ...steel, name: "Metal", revision: current.revision },
    );
    expect(changed.body.scoring_rule.name).toBe("Metal");
    const off = await call("DELETE", ruleActive.DELETE, `${RULES}/${id}/actions/activate`, { id });
    expect(off.body.scoring_rule.active).toBe(false);
    await call("POST", ruleClone.POST, `${RULES}/${id}/actions/clone`, { id });
    expect((await call("GET", rules.GET, RULES)).body.scoring_rules).toHaveLength(2);
    expect((await call("DELETE", rule.DELETE, `${RULES}/${id}`, { id })).status).toBe(204);
    expect((await call("GET", rule.GET, `${RULES}/${id}`, { id })).status).toBe(404);
    expect((await records.get("Leads", lead.id)).fields.Score ?? 0).toBe(0);

    const { entries } = await listAudit(ctx, { entity: "setting:scoring_rules" });
    expect(entries.map(({ action }) => action)).toEqual(
      expect.arrayContaining(["created", "updated", "deactivated", "cloned", "deleted"]),
    );
  });

  it("manages thresholds and tells how many records a person may still get", async () => {
    const { ctx, admin } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const call = client(admin.headers, ctx.orgSlug);
    const input = {
      module: "Leads",
      active: true,
      period: "day",
      users: [{ userId: member.ctx.userId, max: 1 }],
      backlog: null,
      defaultAssigneeId: ctx.userId,
      exemption: { rows: [{ field: "City", comparator: "equal", value: "Van" }], pattern: "1" },
      applyTo: { workflow: true, api: true },
      redistribution: null,
    };
    const created = await call("POST", thresholds.POST, LIMITS, {}, input);
    expect(created.status).toBe(200);
    const { id } = created.body.assignment_threshold;
    const permit = async (caller = call) =>
      (
        await caller(
          "GET",
          modulePermit.GET,
          `/crm/v2.1/Leads/actions/permit_threshold?owner_id=${member.ctx.userId}`,
          { module: "Leads" },
        )
      ).body.permit_threshold;
    expect(await permit()).toEqual({ allow: true, reason: "allowed", remaining_allow_count: 1 });
    const records = getRecordService(ctx);
    const lead = await records.create("Leads", {
      Last_Name: "A",
      Company: "C",
      Owner: member.ctx.userId,
    });
    const exempt = await records.create("Leads", { Last_Name: "B", Company: "C", City: "Van" });
    // Whoever may see the module sees the warning, not only an administrator.
    expect(await permit(client(member.headers, ctx.orgSlug))).toEqual({
      allow: false,
      reason: "limit_reached",
      remaining_allow_count: 0,
    });
    const own = await call(
      "GET",
      recordPermit.GET,
      `/crm/v2.1/Leads/${exempt.id}/actions/permit_threshold?owner_id=${member.ctx.userId}`,
      { module: "Leads", recordId: exempt.id },
    );
    expect(own.body.permit_threshold).toMatchObject({ allow: true, reason: "exempt" });
    const nobody = await call(
      "GET",
      modulePermit.GET,
      "/crm/v2.1/Leads/actions/permit_threshold?owner_id=nobody",
      { module: "Leads" },
    );
    expect(nobody.status).toBe(400);
    const stats = await call("GET", thresholdStats.GET, `${LIMITS}/${id}/stats`, { id });
    expect(stats.body).toMatchObject({ waiting: 0, users: [{ assigned: 1, max: 1 }] });
    await call("DELETE", thresholdActive.DELETE, `${LIMITS}/${id}/actions/activate`, { id });
    expect(await permit()).toMatchObject({ allow: true, reason: "no_threshold" });
    expect((await call("DELETE", threshold.DELETE, `${LIMITS}/${id}`, { id })).status).toBe(204);
    expect(lead.fields.Owner).toBe(member.ctx.userId);
  });

  it("is closed to members and to other organizations", async () => {
    const { ctx, admin } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const created = await client(admin.headers, ctx.orgSlug)("POST", rules.POST, RULES, {}, steel);
    const { id } = created.body.scoring_rule;
    const call = client(member.headers, ctx.orgSlug);
    for (const [method, handler, path, params, body] of [
      ["GET", rules.GET, RULES, {}],
      ["POST", rules.POST, RULES, {}, steel],
      ["GET", rule.GET, `${RULES}/${id}`, { id }],
      ["PUT", rule.PUT, `${RULES}/${id}`, { id }, { ...steel, revision: 1 }],
      ["DELETE", rule.DELETE, `${RULES}/${id}`, { id }],
      ["PUT", ruleActive.PUT, `${RULES}/${id}/actions/activate`, { id }],
      ["POST", ruleClone.POST, `${RULES}/${id}/actions/clone`, { id }],
      ["POST", ruleRun.POST, `${RULES}/${id}/actions/run`, { id }],
      ["GET", thresholds.GET, LIMITS, {}],
      ["POST", thresholds.POST, LIMITS, {}, {}],
      ["GET", thresholdStats.GET, `${LIMITS}/x/stats`, { id: "x" }],
    ] as const)
      expect((await call(method, handler, path, params, body)).status, `${method} ${path}`).toBe(
        403,
      );
    const other = await createTestOrganization();
    const outside = client(other.admin.headers, other.ctx.orgSlug);
    expect((await outside("GET", rule.GET, `${RULES}/${id}`, { id })).status).toBe(404);
    expect((await outside("GET", rules.GET, RULES)).body.scoring_rules).toEqual([]);
  });
});
