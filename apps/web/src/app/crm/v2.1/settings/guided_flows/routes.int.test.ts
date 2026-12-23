import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import * as flows from "@/app/crm/v2.2/[module]/actions/guided_flows/route";
import * as products from "@/app/crm/v2.2/[module]/actions/guided_products/route";
import { getRecordService } from "@/lib/records";
import * as rule from "./[id]/route";
import * as rules from "./route";

const appOrigin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
type Handler = (request: Request, context: { params: Promise<never> }) => Promise<Response>;
const RULES = "/crm/v2.1/settings/guided_flows";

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

const input = (name: string) => ({
  name,
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  questions: [
    { title: "Price", text: "How much?", inputs: [{ module: "Products", field: "Unit_Price" }] },
  ],
});

describe("guided flow routes", () => {
  it("lets a form find products, without the right to change the flow", async () => {
    const { ctx, admin } = await createTestOrganization();
    const call = client(admin.headers, ctx.orgSlug);
    const records = getRecordService(ctx);
    for (const [Product_Name, Unit_Price] of [
      ["Pipe", 10],
      ["Valve", 90.5],
    ] as const)
      await records.create("Products", { Product_Name, Unit_Price, Product_Active: true });
    const created = await call("POST", rules.POST, RULES, {}, input("Find"));
    expect(created.status).toBe(200);
    const { id } = created.body.guided_flow;

    const member = client((await addTestMember(ctx, "member")).headers, ctx.orgSlug);
    expect((await member("GET", rules.GET, RULES)).status).toBe(403);
    expect((await member("DELETE", rule.DELETE, `${RULES}/${id}`, { id })).status).toBe(403);
    const quotes = { module: "Quotes" };
    const offered = await member("GET", flows.GET, "/crm/v2.2/Quotes/actions/guided_flows", quotes);
    expect(offered.body.guided_flows).toMatchObject([{ id, name: "Find" }]);
    const find = (caller: typeof member, body: object) =>
      caller("POST", products.POST, "/crm/v2.2/Quotes/actions/guided_products", quotes, body);
    const found = await find(member, {
      flow: id,
      answers: [{ question: 0, input: 0, from: 90.5 }],
    });
    // The organization has products of its own besides.
    const own = found.body.products.filter(({ name }: { name: string }) =>
      ["Pipe", "Valve"].includes(name),
    );
    expect(own).toMatchObject([{ name: "Valve", unitPrice: 90.5 }]);
    expect((await find(member, { flow: id, answers: "all" })).status).toBe(400);

    const stranger = await createTestOrganization();
    const outside = client(stranger.admin.headers, stranger.ctx.orgSlug);
    expect((await outside("GET", rules.GET, RULES)).body.guided_flows).toEqual([]);
    expect((await find(outside, { flow: id, answers: [] })).status).toBe(404);
  });
});
