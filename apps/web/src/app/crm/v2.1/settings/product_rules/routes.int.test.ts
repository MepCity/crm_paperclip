import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import * as recordsRoute from "@/app/crm/v2.2/[module]/route";
import { getRecordService } from "@/lib/records";
import * as active from "./[id]/actions/activate/route";
import * as rule from "./[id]/route";
import * as rules from "./route";

const appOrigin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
type Handler = (request: Request, context: { params: Promise<never> }) => Promise<Response>;
const RULES = "/crm/v2.1/settings/product_rules";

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

const input = (base: string, needed: string) => ({
  name: "Kit",
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  on: "both",
  criteria: null,
  products: [{ productId: base, criteria: null }],
  required: [
    {
      productId: needed,
      quantity: { kind: "formula", rounding: "ceil", multiplier: 0.5 },
      description: null,
      free: true,
      duplicates: "skip",
    },
  ],
  suggested: [],
  excluded: [],
  update: null,
  limits: null,
});

describe("product rule routes", () => {
  it("brings the needed product into a document of the API, and refuses a circle", async () => {
    const { ctx, admin } = await createTestOrganization();
    const call = client(admin.headers, ctx.orgSlug);
    const records = getRecordService(ctx);
    const product = (name: string) =>
      records.create("Products", { Product_Name: name, Unit_Price: 10, Product_Active: true });
    const pipe = await product("Pipe");
    const seal = await product("Seal");
    const account = await records.create("Accounts", { Account_Name: "Steel" });

    const created = await call("POST", rules.POST, RULES, {}, input(pipe.id, seal.id));
    expect(created.status).toBe(200);
    const circle = await call("POST", rules.POST, RULES, {}, input(seal.id, pipe.id));
    expect(circle.status).toBe(400);

    const quote = await call(
      "POST",
      recordsRoute.POST,
      "/crm/v2.2/Quotes",
      { module: "Quotes" },
      {
        data: [
          {
            Subject: "Q",
            Account_Name: { id: account.id },
            Quoted_Items: [
              { Product_Name: { module: "Products", id: pipe.id }, Quantity: 5, List_Price: 10 },
            ],
          },
        ],
      },
    );
    const { fields } = await records.get("Quotes", quote.body.data[0].details.id);
    expect(fields).toMatchObject({
      Grand_Total: 50,
      Quoted_Items: [
        { Quantity: 5 },
        { Quantity: 3, List_Price: 0, Product_Rule: { name: "Kit" } },
      ],
    });
  });

  it("asks for its own right, and another organization sees nothing", async () => {
    const { ctx, admin } = await createTestOrganization();
    const records = getRecordService(ctx);
    const [one, two] = [
      await records.create("Products", { Product_Name: "Pipe", Product_Active: true }),
      await records.create("Products", { Product_Name: "Seal", Product_Active: true }),
    ];
    const asAdmin = client(admin.headers, ctx.orgSlug);
    const made = await asAdmin("POST", rules.POST, RULES, {}, input(one.id, two.id));
    const { id } = made.body.product_rule;

    const member = await addTestMember(ctx, "member");
    const asMember = client(member.headers, ctx.orgSlug);
    expect((await asMember("GET", rules.GET, RULES)).status).toBe(403);
    expect((await asMember("DELETE", rule.DELETE, `${RULES}/${id}`, { id })).status).toBe(403);
    expect(
      (await asMember("DELETE", active.DELETE, `${RULES}/${id}/actions/activate`, { id })).status,
    ).toBe(403);

    const stranger = await createTestOrganization();
    const outside = client(stranger.admin.headers, stranger.ctx.orgSlug);
    expect((await outside("GET", rules.GET, RULES)).body.product_rules).toEqual([]);
    expect((await outside("GET", rule.GET, `${RULES}/${id}`, { id })).status).toBe(404);
  });
});
