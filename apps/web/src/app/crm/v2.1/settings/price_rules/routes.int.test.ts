import { listAudit } from "@crm/core/audit-log";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import * as preview from "@/app/crm/v2.2/[module]/actions/preview_lines/route";
import * as recordsRoute from "@/app/crm/v2.2/[module]/route";
import { getRecordService } from "@/lib/records";
import * as active from "./[id]/actions/activate/route";
import * as clone from "./[id]/actions/clone/route";
import * as rule from "./[id]/route";
import * as reorder from "./actions/reorder/route";
import * as rules from "./route";

const appOrigin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
type Handler = (request: Request, context: { params: Promise<never> }) => Promise<Response>;
const RULES = "/crm/v2.1/settings/price_rules";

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

const input = (productId: string, value: number) => ({
  name: `Share ${value}`,
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  type: "direct",
  field: "List_Price",
  criteria: null,
  products: [{ productId, criteria: null, price: { kind: "direct", base: "rate", value } }],
});

describe("price rule routes", () => {
  it("manages the rules, and a document gets their price whatever the caller sends", async () => {
    const { ctx, admin } = await createTestOrganization();
    const call = client(admin.headers, ctx.orgSlug);
    const records = getRecordService(ctx);
    const product = await records.create("Products", {
      Product_Name: "Pipe",
      Unit_Price: 100,
      Product_Active: true,
    });
    const account = await records.create("Accounts", { Account_Name: "Steel" });

    const created = await call("POST", rules.POST, RULES, {}, input(product.id, 80));
    expect(created.status).toBe(200);
    const { id } = created.body.price_rule;
    const other = await call("POST", rules.POST, RULES, {}, input(product.id, 60));
    const second = other.body.price_rule.id;

    const lines = [
      { Product_Name: { module: "Products", id: product.id }, Quantity: 3, List_Price: 1 },
    ];
    const data = {
      Subject: "Q",
      Account_Name: { id: account.id },
      Quoted_Items: lines,
    };
    const shown = await call(
      "POST",
      preview.POST,
      "/crm/v2.2/Quotes/actions/preview_lines",
      { module: "Quotes" },
      { data },
    );
    expect(shown.status).toBe(200);
    expect(shown.body).toMatchObject({ rules: true, lines: [{ List_Price: 80, Total: 240 }] });
    const quote = await call(
      "POST",
      recordsRoute.POST,
      "/crm/v2.2/Quotes",
      { module: "Quotes" },
      { data: [data] },
    );
    const quoteId = quote.body.data[0].details.id;
    expect((await records.get("Quotes", quoteId)).fields).toMatchObject({
      Grand_Total: 240,
      Quoted_Items: [{ List_Price: 80, Price_Rule: { id, name: "Share 80" } }],
    });

    expect(
      (await call("PUT", reorder.PUT, `${RULES}/actions/reorder`, {}, { ids: [second, id] }))
        .status,
    ).toBe(204);
    expect(
      (await call("PUT", reorder.PUT, `${RULES}/actions/reorder`, {}, { ids: [second] })).status,
    ).toBe(400);
    const list = (await call("GET", rules.GET, RULES)).body.price_rules;
    expect(list.map((one: { id: string }) => one.id)).toEqual([second, id]);

    const unread = await call("PUT", rule.PUT, `${RULES}/${id}`, { id }, input(product.id, 70));
    expect(unread.status).toBe(400);
    const current = (await call("GET", rule.GET, `${RULES}/${id}`, { id })).body.price_rule;
    const changed = await call(
      "PUT",
      rule.PUT,
      `${RULES}/${id}`,
      { id },
      { ...input(product.id, 70), revision: current.revision },
    );
    expect(changed.body.price_rule.name).toBe("Share 70");
    const off = await call("DELETE", active.DELETE, `${RULES}/${id}/actions/activate`, { id });
    expect(off.body.price_rule.active).toBe(false);
    await call("POST", clone.POST, `${RULES}/${id}/actions/clone`, { id });
    expect((await call("DELETE", rule.DELETE, `${RULES}/${id}`, { id })).status).toBe(204);
    expect((await call("GET", rule.GET, `${RULES}/${id}`, { id })).status).toBe(404);
    // What was agreed stays, whatever became of the rule.
    expect((await records.get("Quotes", quoteId)).fields.Grand_Total).toBe(240);

    const { entries } = await listAudit(ctx, { entity: "setting:price_rules" });
    expect(entries.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "created",
        "updated",
        "reordered",
        "deactivated",
        "cloned",
        "deleted",
      ]),
    );
  });

  it("follows each right of the profile, and another organization sees nothing", async () => {
    const { ctx, admin } = await createTestOrganization();
    const product = await getRecordService(ctx).create("Products", {
      Product_Name: "Pipe",
      Unit_Price: 100,
      Product_Active: true,
    });
    const asAdmin = client(admin.headers, ctx.orgSlug);
    const made = await asAdmin("POST", rules.POST, RULES, {}, input(product.id, 80));
    const { id } = made.body.price_rule;

    const member = await addTestMember(ctx, "member");
    const asMember = client(member.headers, ctx.orgSlug);
    expect((await asMember("GET", rules.GET, RULES)).status).toBe(403);
    expect((await asMember("POST", rules.POST, RULES, {}, input(product.id, 5))).status).toBe(403);
    expect((await asMember("DELETE", rule.DELETE, `${RULES}/${id}`, { id })).status).toBe(403);

    const stranger = await createTestOrganization();
    const outside = client(stranger.admin.headers, stranger.ctx.orgSlug);
    expect((await outside("GET", rules.GET, RULES)).body.price_rules).toEqual([]);
    expect((await outside("GET", rule.GET, `${RULES}/${id}`, { id })).status).toBe(404);
    expect((await outside("DELETE", rule.DELETE, `${RULES}/${id}`, { id })).status).toBe(404);
  });
});
