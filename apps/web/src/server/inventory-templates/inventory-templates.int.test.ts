import path from "node:path";
import { requireOrgContext } from "@crm/core";
import {
  cloneProfile,
  listProfiles,
  putFieldPermissions,
  putModuleDefaults,
  updateProfile,
} from "@crm/core/access";
import {
  type DesignDefinition,
  fieldsOf,
  type TemplateDefinition,
} from "@crm/core/inventory-templates/model";
import type { PrintDocument } from "@crm/core/inventory-templates/print";
import { standardDefinition } from "@crm/core/inventory-templates/ready";
import { testPng } from "@crm/core/inventory-templates/testing";
import { mergeToken } from "@crm/core/mail/merge";
import { CurrencyService } from "@crm/core/records/currency-service";
import { createFixtureRecordService } from "@crm/core/records/fixture";

import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { persistLanguage } from "@/server/personal-settings/language";
import { fillTemplate } from "./fill";

const requestHeaders = vi.hoisted(() => ({ current: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => requestHeaders.current }));

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const routes = path.resolve(__dirname, "../../app/crm/v2.2/settings/inventory_templates");
let org: Awaited<ReturnType<typeof createTestOrganization>>;
let quote: string;
let order: string;

beforeAll(async () => {
  org = await createTestOrganization();
  const records = createFixtureRecordService(org.ctx);
  const account = await records.create("Accounts", { Account_Name: "Öz & Kardeşler" });
  const product = await records.create("Products", {
    Product_Name: "Çelik <Boru>",
    Product_Code: "ÇB-1",
  });
  const line = {
    Product_Name: { module: "Products", id: product.id, name: "Çelik <Boru>" },
    Description: "İnce",
    Quantity: 1.5,
    List_Price: 1000,
    Discount: 100,
    Line_Tax: [],
  };
  const fields = {
    Subject: "Teklif Şğ",
    Account_Name: { module: "Accounts", id: account.id },
    Billing_Street: "Ana Cadde",
    Billing_City: "Ankara",
  };
  quote = (await records.create("Quotes", { ...fields, Quoted_Items: [line, line] })).id;
  order = (await records.create("Sales_Orders", { ...fields, Ordered_Items: [line] })).id;
  await putModuleDefaults(org.ctx, { defaults: [{ module: "Quotes", level: "public_read" }] });
});

async function call(
  method: string,
  key: string,
  {
    as = org.admin.headers,
    params = {},
    json,
    query = "",
    raw,
  }: {
    as?: Headers;
    params?: Record<string, string>;
    json?: unknown;
    query?: string;
    raw?: { bytes: Uint8Array<ArrayBuffer>; name: string };
  } = {},
) {
  const route = await import(/* @vite-ignore */ path.join(routes, key, "route.ts"));
  const headers = new Headers(as);
  headers.set("X-CRM-ORG", org.ctx.orgSlug);
  headers.set("Origin", origin);
  if (raw) {
    headers.set("X-File-Name", encodeURIComponent(raw.name));
    headers.set("Content-Type", "image/png");
  }
  const response: Response = await route[method](
    new Request(`${origin}/crm/v2.2/x${query}`, {
      method,
      headers,
      body: raw?.bytes ?? (json === undefined ? undefined : JSON.stringify(json)),
    }),
    { params: Promise.resolve(params) },
  );
  const isJson = response.headers.get("Content-Type")?.includes("json");
  return {
    status: response.status,
    type: response.headers.get("Content-Type"),
    // biome-ignore lint/suspicious/noExplicitAny: answers of many routes.
    body: (isJson ? await response.json() : Buffer.from(await response.arrayBuffer())) as any,
  };
}
const print = async (module: string, record: string, as?: Headers, template = "") => {
  const answer = await call("GET", "print", {
    ...(as ? { as } : {}),
    query: `?module=${module}&record=${record}&template=${template}`,
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.data as { document: PrintDocument; templateId: string };
};
const flat = ({ header, body, footer }: PrintDocument) =>
  [...header, ...body, ...footer].flatMap((block) =>
    block.type === "columns" ? block.columns.flat() : [block],
  );
const html = (definition: string): TemplateDefinition => ({
  kind: "html",
  page: standardDefinition("Quotes").page,
  numbers: true,
  html: definition,
});
const preview = async (definition: TemplateDefinition, as?: Headers) => {
  const answer = await call("POST", "preview", {
    ...(as ? { as } : {}),
    json: { module: "Quotes", definition, recordId: quote },
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.data.document as PrintDocument;
};

type Permissions = Awaited<ReturnType<typeof cloneProfile>>["permissions"];
/** A member with a profile of their own. */
async function person(change: (permissions: Permissions) => Permissions, hiddenField?: string) {
  const standard = (await listProfiles(org.ctx)).find((profile) => profile.kind === "standard");
  const { id, permissions } = await cloneProfile(org.ctx, {
    sourceProfileId: standard?.id ?? "",
    name: `P ${crypto.randomUUID().slice(0, 8)}`,
  });
  await updateProfile(org.ctx, { profileId: id, permissions: change(permissions) });
  if (hiddenField)
    await putFieldPermissions(org.ctx, {
      module: "Quotes",
      profileId: id,
      fields: [{ field: hiddenField, access: "hidden" }],
    });
  return (await addAccessTestMember(org.ctx, { profile: id })).headers;
}

describe("a printed document", () => {
  it("is the one that was printed before there were templates", async () => {
    const { document, templateId } = await print("Quotes", quote);
    const blocks = flat(document);
    const texts = blocks.flatMap((block) => (block.type === "text" ? [block.html] : []));
    expect(texts[0]).toMatch(/^<h2>.+<\/h2><p>Teklif Şğ<\/p>$/);
    expect(texts[1]).toMatch(/^<h3>Quote #.+<\/h3>$/);
    // A date without a value is not there, nor is the contact.
    expect(blocks.flatMap((block) => (block.type === "field" ? [block.label] : []))).toEqual([
      "Account Name",
    ]);
    expect(blocks.find((block) => block.type === "address")).toMatchObject({
      title: "Billing Address",
      lines: ["Ana Cadde", "Ankara"],
    });
    const products = blocks.find((block) => block.type === "products");
    expect(products?.columns.map(({ title }) => title)).toEqual([
      ..."#|Product Name|Quantity|List Price|Discount|Tax|Total".split("|"),
    ]);
    expect(products?.rows).toHaveLength(2);
    expect(products?.rows[0]?.slice(0, 3)).toEqual([
      { text: "1" },
      { text: "Çelik <Boru>", note: "İnce" },
      { text: expect.stringMatching(/^1[.,]5$/) },
    ]);
    const totals = blocks.find((block) => block.type === "totals");
    expect(totals?.rows.map(({ label }) => label)).toEqual(["Sub Total", "Grand Total"]);

    const file = await call("POST", "print/pdf", {
      json: { module: "Quotes", recordId: quote, templateId: null },
    });
    expect([file.status, file.type]).toEqual([200, "application/pdf"]);
    expect(file.body.toString("latin1", 0, 5)).toBe("%PDF-");
    const list = await call("GET", "");
    const used = list.body.data.find(({ id }: { id: string }) => id === templateId);
    expect(used).toMatchObject({ isReady: true, isDefault: true, lastUsedAt: expect.any(String) });
  });

  it("uses the default of its module and any other template that is chosen", async () => {
    const made = await call("POST", "", {
      json: { module: "Sales_Orders", name: "Kısa", definition: html("<p>Kısa</p>") },
    });
    const params = { templateId: made.body.data.id as string };
    expect((await print("Sales_Orders", order)).templateId).not.toBe(params.templateId);
    expect((await print("Sales_Orders", order, undefined, params.templateId)).templateId).toBe(
      params.templateId,
    );
    expect((await call("PUT", "[templateId]/default", { params })).status).toBe(400);
    await call("PUT", "[templateId]/sharing", { params, json: { visibility: "public" } });
    expect((await call("PUT", "[templateId]/default", { params })).status).toBe(200);
    expect((await print("Sales_Orders", order)).templateId).toBe(params.templateId);
  });

  it("escapes values, repeats the row of the products and fills nothing twice", async () => {
    const token = (field: string) => mergeToken("Products", field);
    const document = await preview(
      html(
        `<p>${mergeToken("Quotes", "Account_Name")} ${mergeToken("Quotes", "Nope")}|</p><table><tr><td>Ad</td></tr><tr><td>${token("Sequence_Number")} ${token("Product_Name")} ${token("Product_Code")}</td></tr></table>`,
      ),
    );
    const [content] = document.body;
    const shown = content?.type === "text" ? content.html : "";
    expect(shown).toContain("<p>Öz &amp; Kardeşler |</p>");
    expect(shown.match(/<tr/g)).toHaveLength(3);
    expect(shown).toContain("<td>1 Çelik &lt;Boru&gt; ÇB-1</td>");
    expect(shown).toContain("<td>2 Çelik &lt;Boru&gt; ÇB-1</td>");
    expect(document.footer).toHaveLength(1);

    const text = await preview({
      kind: "text",
      page: standardDefinition("Quotes").page,
      numbers: false,
      text: `<b>\n${token("Product_Name")} x ${token("Quantity")}\nson`,
    });
    const [plain] = text.body;
    expect(plain?.type === "text" ? plain.html.replace(/<\/?pre>/g, "").split("\n") : []).toEqual([
      "&lt;b&gt;",
      expect.stringMatching(/^Çelik &lt;Boru&gt; x 1[.,]5$/),
      expect.stringMatching(/^Çelik &lt;Boru&gt; x 1[.,]5$/),
      "son",
    ]);
  });

  it("offers and prints the fields of the account of the document", async () => {
    const { body } = await call("GET", "fields", { query: "?module=Quotes" });
    expect(body.data).toContainEqual({
      module: "Quotes__Account_Name",
      name: "Phone",
      label: "Phone",
      link: { field: "Account_Name", label: "Account Name", module: "Accounts" },
    });
    const document = await preview(
      html(`<p>${mergeToken("Quotes__Account_Name", "Account_Name")}|</p>`),
    );
    const [content] = document.body;
    expect(content?.type === "text" ? content.html : "").toContain("<p>Öz &amp; Kardeşler|</p>");
  });
});

describe("language and money", () => {
  it("prints in the reader's language and the home currency, with the discount before the tax", async () => {
    const own = await createTestOrganization();
    await persistLanguage(own.ctx.userId, "tr");
    requestHeaders.current = own.admin.headers;
    await new CurrencyService(own.ctx).confirmHome({
      isoCode: "EUR",
      symbol: "€",
      prefixSymbol: true,
      decimalPlaces: 2,
    });
    const ctx = await requireOrgContext(own.admin.headers, own.ctx.orgSlug);
    const records = createFixtureRecordService(ctx);
    const product = await records.create("Products", { Product_Name: "Boru" });
    const { id } = await records.create("Sales_Orders", {
      Subject: "Sipariş",
      Account_Name: await records
        .create("Accounts", { Account_Name: "Şahin" })
        .then((account) => ({ module: "Accounts", id: account.id })),
      Ordered_Items: [
        {
          Product_Name: { module: "Products", id: product.id },
          Quantity: 1,
          List_Price: 1000,
          Line_Tax: [],
        },
      ],
      Discount: 10,
    });
    const definition = standardDefinition("Sales_Orders");
    const document = await fillTemplate(ctx, {
      module: "Sales_Orders",
      definition: {
        ...definition,
        body: definition.body.map((block) =>
          block.type === "totals" ? { ...block, keepZero: true } : block,
        ),
      },
      record: await records.get("Sales_Orders", id),
      hasLogo: false,
    });
    requestHeaders.current = new Headers();
    const blocks = flat(document);
    expect(document.language).toBe("tr");
    expect(blocks.flatMap((block) => (block.type === "address" ? [block.empty] : []))).toEqual([
      "Fatura adresi girilmemiş",
      "Teslimat adresi girilmemiş",
    ]);
    const totals = blocks.find((block) => block.type === "totals");
    expect(totals?.rows.map(({ label }) => label)).toEqual([
      "Ara Toplam",
      "İndirim",
      "Vergi",
      "Yuvarlama",
      "Genel Toplam",
    ]);
    for (const { value } of totals?.rows ?? []) expect(value).toContain("€");
    expect(totals?.rows.at(-1)?.value).toContain("990,00");
  });
});

describe("rights", () => {
  it("leaves out a field the reader may not see, with its label", async () => {
    const reader = await person((permissions) => permissions, "Grand_Total");
    const shown = flat((await print("Quotes", quote, reader)).document);
    const totals = shown.find((block) => block.type === "totals");
    expect(totals?.rows.map(({ label }) => label)).toEqual(["Sub Total"]);
    const seller = await person(
      (permissions) => ({
        ...permissions,
        admin: { ...permissions.admin, manageTemplates: true },
      }),
      "Subject",
    );
    const definition: DesignDefinition = {
      ...standardDefinition("Quotes"),
      header: [
        {
          id: "x",
          type: "field",
          align: "left",
          background: "",
          space: "none",
          field: "Quotes.Subject",
          label: "before",
          text: "Gizli",
          keepEmpty: true,
        },
      ],
    };
    const document = await preview(definition, seller);
    expect(document.header).toEqual([]);
    expect(JSON.stringify(document)).not.toContain("Teklif Şğ");
    expect(fieldsOf(definition).has("Quotes.Subject")).toBe(true);
  });

  it("asks for Print View, and for the management of templates to change one", async () => {
    const noPrint = await person((permissions) => ({
      ...permissions,
      tools: { ...permissions.tools, printView: [] },
    }));
    const query = `?module=Quotes&record=${quote}`;
    expect((await call("GET", "print", { as: noPrint, query })).status).toBe(403);
    const reader = await person((permissions) => permissions);
    expect((await call("GET", "print", { as: reader, query })).status).toBe(200);
    const json = { module: "Quotes", name: "x", definition: html("<p>x</p>") };
    expect((await call("POST", "", { as: reader, json })).status).toBe(403);
    expect((await call("POST", "preview", { as: reader, json })).status).toBe(403);
  });

  it("gives the logo to everybody who prints, and refuses what is not an image", async () => {
    const raw = { bytes: testPng(), name: "logo.png" };
    expect((await call("POST", "images", { raw, query: "?use=logo" })).status).toBe(200);
    const reader = await person((permissions) => permissions);
    const image = await call("GET", "images/[imageId]", {
      as: reader,
      params: { imageId: "logo" },
    });
    expect([image.status, image.type]).toEqual([200, "image/png"]);
    const svg = {
      bytes: new TextEncoder().encode("<svg onload='x()'/>"),
      name: "logo.png",
    };
    expect((await call("POST", "images", { raw: svg })).status).toBe(400);
  });
});
