import path from "node:path";
import { mergeToken } from "@crm/core/mail/merge";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, expect, it } from "vitest";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const routes = path.resolve(__dirname, "../../app/crm/v2.2");
let org: Awaited<ReturnType<typeof createTestOrganization>>;
let member: Awaited<ReturnType<typeof addTestMember>>;
let lead: string;

beforeAll(async () => {
  org = await createTestOrganization();
  member = await addTestMember(org.ctx, "member");
  const record = await createFixtureRecordService(org.ctx).create("Leads", {
    Last_Name: `<b onmouseover="x()">Yılmaz</b>`,
    Company: "Öz & Kardeşler",
    Annual_Revenue: 1234567,
    Owner: org.ctx.userId,
  });
  lead = record.id;
});

async function call(
  headersOf: Headers,
  method: string,
  key: string,
  params: Record<string, string> = {},
  json?: unknown,
  query = "",
) {
  const route = await import(/* @vite-ignore */ path.join(routes, key, "route.ts"));
  const headers = new Headers(headersOf);
  headers.set("X-CRM-ORG", org.ctx.orgSlug);
  headers.set("Origin", origin);
  const response: Response = await route[method](
    new Request(`${origin}/crm/v2.2/x${query}`, {
      method,
      headers,
      body: json === undefined ? undefined : JSON.stringify(json),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: response.status, body: await response.json() };
}

const TEMPLATES = "settings/email_templates";
const last = mergeToken("Leads", "Last_Name");
const body = {
  module: "Leads",
  name: "Teklif",
  subject: `${last} / ${mergeToken("Leads", "Company")}`,
  bodyHtml: `<p>${last}, ${mergeToken("Leads", "Annual_Revenue")} ${mergeToken("Users", "Email")}${mergeToken("Leads", "Nope")}</p>`,
};

it("fills a template from the record with escaped values and marks it used", async () => {
  const created = await call(org.admin.headers, "POST", TEMPLATES, {}, body);
  expect(created.status).toBe(200);
  const templateId = created.body.data.id as string;
  const target = { record: { module: "Leads", recordId: lead } };
  const filled = await call(
    org.admin.headers,
    "POST",
    `${TEMPLATES}/[templateId]/render`,
    { templateId },
    target,
  );
  expect(filled.status, JSON.stringify(filled.body)).toBe(200);
  expect(filled.body.data.subject).toBe(`<b onmouseover="x()">Yılmaz</b> / Öz & Kardeşler`);
  expect(filled.body.data.bodyHtml).toContain("<p>&lt;b onmouseover=&quot;x()&quot;&gt;Yılmaz");
  expect(filled.body.data.bodyHtml).toMatch(/1.234.567/);
  expect(filled.body.data.bodyHtml).toMatch(/@/);
  expect(filled.body.data.bodyHtml).not.toContain("$");
  const list = await call(member.headers, "GET", TEMPLATES);
  expect(list.body.data).toEqual([]);
  const mine = await call(org.admin.headers, "GET", TEMPLATES);
  expect(mine.body.data[0].lastUsedAt).toEqual(expect.any(String));

  const unfilled = await call(
    org.admin.headers,
    "POST",
    `${TEMPLATES}/[templateId]/render`,
    { templateId },
    { record: null },
  );
  expect(unfilled.body.data.subject).toBe(body.subject);
  const wrong = await call(
    org.admin.headers,
    "POST",
    `${TEMPLATES}/[templateId]/render`,
    { templateId },
    { record: { module: "Deals", recordId: lead } },
  );
  expect(wrong.status).toBe(400);
});

it("lets only people who manage templates change them", async () => {
  const [mine] = (await call(org.admin.headers, "GET", TEMPLATES)).body.data;
  const params = { templateId: mine.id as string };
  await call(org.admin.headers, "PUT", `${TEMPLATES}/[templateId]/sharing`, params, {
    visibility: "public",
  });
  expect((await call(member.headers, "GET", TEMPLATES)).body.data).toHaveLength(1);
  const attempts = [
    call(member.headers, "POST", TEMPLATES, {}, body),
    call(member.headers, "PATCH", `${TEMPLATES}/[templateId]`, params, { name: "x" }),
    call(member.headers, "DELETE", `${TEMPLATES}/[templateId]`, params),
    call(member.headers, "POST", `${TEMPLATES}/folders`, {}, { name: "x" }),
    call(member.headers, "PUT", `${TEMPLATES}/[templateId]/sharing`, params, {
      visibility: "private",
    }),
  ];
  for (const { status } of await Promise.all(attempts)) expect(status).toBe(403);
  const star = await call(member.headers, "PUT", `${TEMPLATES}/[templateId]/favorite`, params);
  expect(star.status).toBe(200);
});

it("previews unsaved text with the newest record", async () => {
  const preview = await call(org.admin.headers, "POST", `${TEMPLATES}/preview`, {}, body);
  expect(preview.body.data).toMatchObject({ recordId: lead });
  expect(preview.body.data.subject).toContain("Öz & Kardeşler");
  const fields = await call(
    org.admin.headers,
    "GET",
    `${TEMPLATES}/merge_fields`,
    {},
    undefined,
    "?module=Leads",
  );
  expect(fields.body.data).toContainEqual({ module: "Leads", name: "Company", label: "Company" });
});

it("keeps a draft and refuses to send without a connected account", async () => {
  const draftId = crypto.randomUUID();
  const saved = await call(
    org.admin.headers,
    "PUT",
    "mail/drafts/[draftId]",
    { draftId },
    {
      to: "a@example.test",
      subject: "Taslak",
      bodyHtml: "<p>Merhaba</p>",
      record: { module: "Leads", id: lead },
    },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const sent = await call(org.admin.headers, "POST", "mail/messages", {}, { subject: "Taslak" });
  expect(sent).toMatchObject({ status: 409, body: { code: "mail_not_connected" } });
  const list = await call(
    org.admin.headers,
    "GET",
    "mail/drafts",
    {},
    undefined,
    `?module=Leads&record=${lead}`,
  );
  expect(list.body.data).toMatchObject([{ id: draftId, subject: "Taslak" }]);
  expect((await call(member.headers, "GET", "mail/drafts/[draftId]", { draftId })).status).toBe(
    404,
  );
  expect((await call(org.admin.headers, "GET", "mail/mailboxes")).body).toEqual({ data: [] });
});
