import { type AuditQuery, listAudit } from "@crm/core/audit-log";
import { mergeToken } from "@crm/core/mail/merge";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, expect, it } from "vitest";
import { DELETE, PATCH } from "@/app/crm/v2.2/settings/unsubscribe_links/[linkId]/route";
import { POST as preview } from "@/app/crm/v2.2/settings/unsubscribe_links/preview/route";
import { GET, POST } from "@/app/crm/v2.2/settings/unsubscribe_links/route";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
let org: Awaited<ReturnType<typeof createTestOrganization>>;
let member: Awaited<ReturnType<typeof addTestMember>>;
beforeAll(async () => {
  org = await createTestOrganization();
  member = await addTestMember(org.ctx, "member");
});

type Route = (request: Request, context: never) => Promise<Response>;
async function call(route: unknown, method: string, as: Headers, body?: unknown, linkId = "") {
  const headers = new Headers(as);
  headers.set("Origin", origin);
  headers.set("X-CRM-ORG", org.ctx.orgSlug);
  const path = `/crm/v2.2/settings/unsubscribe_links${linkId && `/${linkId}`}`;
  const response = await (route as Route)(
    new Request(`${origin}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ linkId }) } as never,
  );
  return { status: response.status, body: await response.json() };
}
const link = {
  name: "Newsletter",
  pageUrl: null,
  redirectUrl: "https://example.test/bye",
  pageText: `Bye from ${mergeToken("Organization", "Name")}`,
  doneText: "",
};

it("lets everybody choose a link, and only the settings profile change one", async () => {
  expect((await call(POST, "POST", member.headers, link)).status).toBe(403);
  const { headers } = org.admin;
  const made = await call(POST, "POST", headers, link);
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const { id } = made.body.data;
  expect((await call(POST, "POST", headers, link)).status).toBe(400);
  for (const redirectUrl of ["javascript:alert(1)", "ftp://example.test", "//example.test"])
    expect(
      (await call(POST, "POST", headers, { ...link, name: redirectUrl, redirectUrl })).status,
    ).toBe(400);
  const listed = await call(GET, "GET", member.headers);
  expect(listed.body.address).toMatch(/\/unsubscribe\/$/);
  expect(listed.body.data.map((row: { name: string }) => row.name)).toEqual(["", "Newsletter"]);

  const { revision } = listed.body.data[1];
  const changed = { ...link, name: "News", revision };
  expect((await call(PATCH, "PATCH", headers, changed, id)).status).toBe(200);
  expect((await call(PATCH, "PATCH", headers, changed, id)).status).toBe(400);
  expect((await call(DELETE, "DELETE", headers, undefined, "default")).status).toBe(404);
  expect((await call(DELETE, "DELETE", headers, undefined, id)).status).toBe(200);
  const audit = await listAudit(org.ctx, { entity: "setting:unsubscribe_links" } as AuditQuery);
  expect(audit.entries.map(({ action }) => action).sort()).toEqual([
    "created",
    "deleted",
    "updated",
  ]);
});

it("previews the pages with the name of the organization and without markup", async () => {
  const shown = await call(preview, "POST", org.admin.headers, {
    pageText: `<script>x</script>Bye ${mergeToken("Organization", "Name")}`,
    doneText: "",
  });
  expect(shown.status).toBe(200);
  expect(shown.body.data.page).toContain("Bye Test Organization");
  expect(shown.body.data.page).not.toContain("<script>x");
});
