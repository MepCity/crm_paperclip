import path from "node:path";
import { setOrganizationTimeZone } from "@crm/core";
import { cloneProfile, listProfiles, putFieldPermissions, updateProfile } from "@crm/core/access";
import { addTestFields, everyField } from "@crm/core/customization/test-fields";
import { mergeToken } from "@crm/core/mail/merge";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { addAccessTestMember, addTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, expect, it } from "vitest";
import { getRecordService } from "@/lib/records";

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
  expect(list.body.data).toMatchObject([{ name: "Big Deal Alert" }]);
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
  expect((await call(member.headers, "GET", TEMPLATES)).body.data).toHaveLength(2);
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

it("writes values as the organization shows them and never the name of a hidden record", async () => {
  await setOrganizationTimeZone(org.ctx, { timeZone: "Asia/Tokyo" });
  // May write templates, but opens only their own records.
  const standard = (await listProfiles(org.ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(org.ctx, {
    sourceProfileId: standard?.id as string,
    name: "Template writer",
  });
  await updateProfile(org.ctx, {
    profileId: profile.id,
    permissions: {
      ...profile.permissions,
      admin: { ...profile.permissions.admin, manageTemplates: true },
    },
  });
  const writer = await addAccessTestMember(org.ctx, { profile: profile.id });
  const records = getRecordService(org.ctx);
  const account = await records.create("Accounts", {
    Account_Name: "Gizli Holding",
    Owner: org.ctx.userId,
  });
  const deal = await records.create("Deals", {
    Deal_Name: "Teklif",
    Stage: "Qualification",
    Amount: 1234567.5,
    Closing_Date: "2026-11-30",
    Account_Name: { module: "Accounts", id: account.id, name: "Gizli Holding" },
    Owner: writer.ctx.userId,
  });
  const event = await records.create("Events", {
    Event_Title: "Fuar",
    Meeting_Venue__s: "In-office",
    Start_DateTime: "2026-12-01T20:30:00Z",
    End_DateTime: "2026-12-01T21:30:00Z",
    Owner: writer.ctx.userId,
  });
  const allDay = await records.create("Events", {
    Event_Title: "Tatil",
    Meeting_Venue__s: "In-office",
    All_day: true,
    Start_DateTime: "2026-12-01T00:00:00Z",
    End_DateTime: "2026-12-01T00:00:00Z",
    Owner: writer.ctx.userId,
  });
  const text = (module: string, names: string[]) => ({
    module,
    name: `${module} values`,
    subject: "x",
    bodyHtml: `<p>${names.map((name) => mergeToken(module, name)).join("|")}</p>`,
  });
  const show = async (headers: Headers, input: ReturnType<typeof text>, recordId: string) => {
    const seen = await call(headers, "POST", `${TEMPLATES}/preview`, {}, { ...input, recordId });
    expect(seen.status, JSON.stringify(seen.body)).toBe(200);
    return seen.body.data.bodyHtml.replace(/<\/?p>/g, "").split("|") as string[];
  };

  const dealText = text("Deals", ["Amount", "Closing_Date", "Owner", "Account_Name"]);
  const [amount, closing, owner, linked] = await show(org.admin.headers, dealText, deal.id);
  expect(amount).toMatch(/1.234.567[.,]50?/);
  expect(closing).toMatch(/2026/);
  expect(closing).not.toBe("2026-11-30");
  expect(owner).toBe(writer.user.name);
  expect(linked).toBe("Gizli Holding");

  // The deal's owner may open the deal, not the account of someone else.
  const hidden = await show(writer.headers, dealText, deal.id);
  expect(hidden).toEqual([amount, closing, owner, ""]);
  const created = await call(org.admin.headers, "POST", TEMPLATES, {}, dealText);
  const params = { templateId: created.body.data.id as string };
  await call(org.admin.headers, "PUT", `${TEMPLATES}/[templateId]/sharing`, params, {
    visibility: "public",
  });
  const rendered = await call(writer.headers, "POST", `${TEMPLATES}/[templateId]/render`, params, {
    record: { module: "Deals", recordId: deal.id },
  });
  expect(rendered.status, JSON.stringify(rendered.body)).toBe(200);
  expect(rendered.body.data.bodyHtml).toContain(writer.user.name);
  expect(rendered.body.data.bodyHtml).not.toContain("Gizli");
  expect(rendered.body.data.bodyHtml).not.toContain(account.id);

  // 20:30 UTC is 05:30 on the next day in the organization's zone.
  const eventText = text("Events", ["Start_DateTime"]);
  const [start] = await show(org.admin.headers, eventText, event.id);
  expect(start).toMatch(/5:30/);
  expect(start).toMatch(/\b0?2\b/);
  const [day] = await show(org.admin.headers, eventText, allDay.id);
  expect(day).toMatch(/\b0?1\b/);
  expect(day).not.toContain(":");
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
  expect(sent).toMatchObject({ status: 409, body: { code: "mail_sending_closed" } });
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
  expect((await call(org.admin.headers, "GET", "mail/mailboxes")).body).toEqual({
    data: [],
    sending: "closed",
    permission: expect.any(String),
  });
});

it("offers and fills every kind of field an organization added", async () => {
  await addTestFields(org.ctx, "Contacts");
  const offered = await call(
    org.admin.headers,
    "GET",
    `${TEMPLATES}/merge_fields`,
    {},
    undefined,
    "?module=Contacts",
  );
  const names = offered.body.data.map((field: { name: string }) => field.name);
  expect(names).toEqual(
    expect.arrayContaining(
      everyField.filter((field) => !field.upload).map((field) => field.apiName),
    ),
  );
  expect(names).not.toContain("Photos");
  const contact = await getRecordService(org.ctx).create("Contacts", {
    Last_Name: "Kaya",
    Owner: org.ctx.userId,
    Choices: ["x", "z"],
    Choice: "a",
    Engineer: org.ctx.userId,
  });
  const token = (name: string) => mergeToken("Contacts", name);
  const created = await call(
    org.admin.headers,
    "POST",
    TEMPLATES,
    {},
    {
      module: "Contacts",
      name: "Eklenen alanlar",
      subject: `${token("Choice")} / ${token("Number")}`,
      bodyHtml: `<p>${token("Choices")}</p>`,
    },
  );
  const templateId = created.body.data.id as string;
  const filled = await call(
    org.admin.headers,
    "POST",
    `${TEMPLATES}/[templateId]/render`,
    { templateId },
    { record: { module: "Contacts", recordId: contact.id } },
  );
  expect(filled.status).toBe(200);
  const text = JSON.stringify(filled.body);
  expect(text).toContain("a label / K-7/26");
  expect(text).toContain("x label");
  expect(text).toContain("z label");
});

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16, 1),
]);
/** Requests with raw bytes in one of the two directions. */
async function raw(
  headersOf: Headers,
  method: "GET" | "POST",
  key: string,
  params: Record<string, string> = {},
  file?: { name: string; bytes: Buffer },
  query = "",
): Promise<Response> {
  const route = await import(/* @vite-ignore */ path.join(routes, key, "route.ts"));
  const headers = new Headers(headersOf);
  headers.set("X-CRM-ORG", org.ctx.orgSlug);
  headers.set("Origin", origin);
  if (file) {
    headers.set("X-File-Name", encodeURIComponent(file.name));
    headers.set("Content-Length", String(file.bytes.byteLength));
  }
  return route[method](
    new Request(`${origin}/crm/v2.2/x${query}`, {
      method,
      headers,
      body: file ? new Uint8Array(file.bytes) : undefined,
    }),
    { params: Promise.resolve(params) },
  );
}

it("stores the files of a template and gives them only to people who see it", async () => {
  const logo = { name: "logo.png", bytes: PNG };
  const refused = await raw(member.headers, "POST", `${TEMPLATES}/files`, {}, logo);
  expect(refused.status).toBe(403);
  const image = await raw(org.admin.headers, "POST", `${TEMPLATES}/files`, {}, logo, "?use=image");
  expect(image.status).toBe(200);
  const { imageId } = (await image.json()).data;
  const page = { name: "page.png", bytes: Buffer.from("<script>alert(1)</script>") };
  expect(
    (await raw(org.admin.headers, "POST", `${TEMPLATES}/files`, {}, page, "?use=image")).status,
  ).toBe(400);
  const list = { name: "Fiyat.txt", bytes: Buffer.from("fiyat") };
  const attached = await raw(org.admin.headers, "POST", `${TEMPLATES}/files`, {}, list);
  const fileId = (await attached.json()).data.id as string;

  const created = await call(
    org.admin.headers,
    "POST",
    TEMPLATES,
    {},
    {
      ...body,
      name: "Tasarım",
      bodyHtml: `<div data-block="page"><img src="cid:${imageId}" onerror="x()"><form action="https://evil.test"><input name="a"></form><a href="javascript:x()">k</a></div><script>x()</script>`,
      attachmentIds: [fileId],
    },
  );
  const templateId = created.body.data.id as string;
  expect(created.body.data.bodyHtml).toBe(
    `<div data-block="page"><img src="cid:${imageId}" alt=""><a>k</a></div>`,
  );
  const readImage = (who: Headers) => raw(who, "GET", "mail/images/[imageId]", { imageId });
  const readFile = (who: Headers) => raw(who, "GET", `${TEMPLATES}/files/[fileId]`, { fileId });
  const shown = await readImage(org.admin.headers);
  expect(shown.headers.get("content-disposition")).toContain("attachment");
  expect(Buffer.from(await shown.arrayBuffer()).equals(PNG)).toBe(true);
  expect(await (await readFile(org.admin.headers)).text()).toBe("fiyat");
  expect((await readImage(member.headers)).status).toBe(404);
  expect((await readFile(member.headers)).status).toBe(404);

  const draftId = crypto.randomUUID();
  const copyFiles = () =>
    call(
      member.headers,
      "POST",
      "mail/drafts/[draftId]/template_files",
      { draftId },
      {
        templateId,
      },
    );
  await call(member.headers, "PUT", "mail/drafts/[draftId]", { draftId }, { bodyHtml: "" });
  expect((await copyFiles()).status).toBe(404);
  await call(
    org.admin.headers,
    "PUT",
    `${TEMPLATES}/[templateId]/sharing`,
    { templateId },
    {
      visibility: "public",
    },
  );
  expect((await copyFiles()).body.data).toMatchObject([{ name: "Fiyat.txt" }]);
  expect((await readImage(member.headers)).status).toBe(200);
});

it("never puts a hidden field in the text or in a link", async () => {
  const standard = (await listProfiles(org.ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(org.ctx, {
    sourceProfileId: standard?.id as string,
    name: "No website",
  });
  await updateProfile(org.ctx, {
    profileId: profile.id,
    permissions: {
      ...profile.permissions,
      admin: { ...profile.permissions.admin, manageTemplates: true },
    },
  });
  await putFieldPermissions(org.ctx, {
    profileId: profile.id,
    module: "Leads",
    fields: [{ field: "Website", access: "hidden" }],
  });
  const reader = await addAccessTestMember(org.ctx, { profile: profile.id });
  const record = await getRecordService(org.ctx).create("Leads", {
    Last_Name: "Ada",
    Company: "Mep",
    Website: "https://gizli.example/adres",
    Owner: reader.ctx.userId,
  });
  const website = mergeToken("Leads", "Website");
  const input = {
    module: "Leads",
    name: "Bağlantı",
    subject: `Site ${website}`,
    bodyHtml: `<p>${mergeToken("Leads", "Last_Name")} ${website}</p><a href="${website}">git</a>`,
  };
  const created = await call(org.admin.headers, "POST", TEMPLATES, {}, input);
  const params = { templateId: created.body.data.id as string };
  await call(org.admin.headers, "PUT", `${TEMPLATES}/[templateId]/sharing`, params, {
    visibility: "public",
  });
  const target = { record: { module: "Leads", recordId: record.id } };
  const render = (who: Headers) =>
    call(who, "POST", `${TEMPLATES}/[templateId]/render`, params, target);
  expect((await render(org.admin.headers)).body.data.bodyHtml).toContain(
    'href="https://gizli.example/adres"',
  );
  const answers = [
    await render(reader.headers),
    await call(
      reader.headers,
      "POST",
      `${TEMPLATES}/preview`,
      {},
      {
        ...input,
        recordId: record.id,
      },
    ),
  ];
  for (const answer of answers) {
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.data.bodyHtml).toContain("Ada");
    expect(JSON.stringify(answer.body)).not.toContain("gizli");
  }
});
