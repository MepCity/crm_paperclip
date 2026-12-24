import { addTestMember, createTestOrganization } from "@crm/core/testing";
import type { AbTestView } from "@crm/core/webforms/ab-model";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as seen } from "@/app/api/public/webforms/[publicKey]/seen/route";
import { POST as submit } from "@/app/api/public/webforms/[publicKey]/submissions/route";
import { POST as act } from "@/app/crm/v2.1/settings/webforms/ab_tests/[id]/actions/[action]/route";
import { POST as preview } from "@/app/crm/v2.1/settings/webforms/ab_tests/[id]/preview/route";
import {
  GET as read,
  DELETE as remove,
  PUT as save,
} from "@/app/crm/v2.1/settings/webforms/ab_tests/[id]/route";
import { POST as create, GET as list } from "@/app/crm/v2.1/settings/webforms/ab_tests/route";
import { GET as page } from "@/app/f/[publicKey]/route";
import { getWebforms } from "@/lib/webforms";

type Handler = (
  request: Request,
  context: { params?: Promise<Record<string, string>> },
) => Promise<Response>;
const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const ORIGIN = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const field = (fieldApiName: string, required = false) => ({
  fieldApiName,
  label: fieldApiName,
  required,
  hidden: false,
  helpText: "",
});
const FIELDS = [field("Last_Name", true), field("Company", true), field("Email")];

let organization: Awaited<ReturnType<typeof createTestOrganization>>;
let publicKey = "";
let test: AbTestView;

const settings = async (
  handler: unknown,
  method: string,
  params: Record<string, string> = {},
  body?: unknown,
  headers = organization.admin.headers,
) => {
  const own = new Headers(headers);
  own.set("X-CRM-ORG", organization.ctx.orgSlug);
  own.set("Origin", ORIGIN);
  return (handler as Handler)(
    new Request(`${ORIGIN}/crm/v2.1/settings/webforms/ab_tests`, {
      method,
      headers: own,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  );
};
const view = async (response: Response) => {
  expect(response.status, await response.clone().text()).toBe(200);
  return ((await response.json()) as { test: AbTestView }).test;
};
const numbers = async () => {
  const now = await view(await settings(read, "GET", { id: test.id }));
  return now.variants.map(({ visitors, started, submissions }) => [visitors, started, submissions]);
};

beforeAll(async () => {
  organization = await createTestOrganization();
  const { ctx } = organization;
  const form = await getWebforms().createForm(ctx, { name: "Teklif", module: "Leads" });
  await getWebforms().updateDraft(ctx, form.id, { fields: FIELDS });
  await getWebforms().publish(ctx, form.id);
  ({ publicKey } = await getWebforms().regeneratePublicKey(ctx, form.id));
  test = await view(await settings(create, "POST", {}, { name: "Düğme", formId: form.id }));
});
afterEach(() => vi.unstubAllEnvs());

const open = (query = "", headers: Record<string, string> = {}) =>
  page(
    new Request(`http://127.0.0.1:3000/f/${publicKey}${query}`, {
      headers: { "user-agent": CHROME, "sec-fetch-dest": "iframe", ...headers },
    }),
    { params: Promise.resolve({ publicKey }) },
  );
/** The way of a browser: follows the redirect and keeps the cookie unless it is told not to. */
async function visit(cookie?: string) {
  let jar = cookie;
  let response = await open("?utm_source=mail", jar ? { cookie: jar } : {});
  if (response.status === 302) {
    jar = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    const where = response.headers.get("location") ?? "";
    expect(where).toBe(`/f/${publicKey}?utm_source=mail&_ab=1`);
    response = await open(where.slice(where.indexOf("?")), { cookie: jar });
  }
  expect(response.status).toBe(200);
  const html = await response.text();
  return {
    cookie: jar,
    html,
    token: /name="_token" value="([^"]+)"/.exec(html)?.[1] ?? "",
    variant: html.includes("Hemen ara"),
    counted: html.includes("/seen"),
  };
}
const tell = (token: string, step: string, agent = CHROME) =>
  seen(
    new Request(`http://127.0.0.1:3000/api/public/webforms/${publicKey}/seen`, {
      method: "POST",
      headers: { "user-agent": agent },
      body: JSON.stringify({ token, step }),
    }),
    { params: Promise.resolve({ publicKey }) },
  );

describe("the settings of a test", () => {
  it("are closed to members without the right", async () => {
    const member = await addTestMember(organization.ctx, "member");
    const id = { id: test.id };
    for (const [handler, method, params, body] of [
      [list, "GET", {}, undefined],
      [create, "POST", {}, { name: "x", formId: test.formId }],
      [read, "GET", id, undefined],
      [save, "PUT", id, {}],
      [remove, "DELETE", id, undefined],
      [preview, "POST", id, {}],
      [act, "POST", { ...id, action: "start" }, undefined],
    ] as const)
      expect((await settings(handler, method, params, body, member.headers)).status).toBe(403);
  });

  it("are saved, previewed and started", async () => {
    const design = {
      fields: FIELDS.slice(0, 2),
      buttonLabel: "Hemen ara",
      style: { font: "serif", background: "#fff7ed", button: "#ffd166" },
    };
    const shown = await settings(preview, "POST", { id: test.id }, design);
    const { html } = (await shown.json()) as { html: string };
    expect(html).toContain("Hemen ara");
    expect(html).toContain("background-color: #fff7ed");
    // Dark letters on a light button.
    expect(html).toContain("background: #ffd166; color: #0f172a");
    expect(html).not.toContain("<script");
    const bad = { ...design, style: { button: "red;} body{display:none" } };
    expect((await settings(preview, "POST", { id: test.id }, bad)).status).toBe(400);

    await view(
      await settings(
        save,
        "PUT",
        { id: test.id },
        {
          name: "Düğme",
          samplePercent: 100,
          originalShare: 50,
          startOn: null,
          ending: { kind: "duration", count: 1, unit: "month" },
          autoLaunch: false,
          minConversion: null,
          notify: false,
          variants: [{ name: "Kısa", share: 50, ...design }],
        },
      ),
    );
    const started = await view(await settings(act, "POST", { id: test.id, action: "start" }));
    expect(started.status).toBe("running");
    expect((await settings(act, "POST", { id: test.id, action: "explode" })).status).toBe(404);
  });
});

describe("a visitor of the embedded form", () => {
  it("sees the same version again and counts once", async () => {
    const before = await numbers();
    const first = await visit();
    expect(first.counted).toBe(true);
    for (let time = 0; time < 5; time += 1) {
      const again = await visit(first.cookie);
      expect(again.variant).toBe(first.variant);
      expect((await tell(again.token, "seen")).status).toBe(204);
    }
    await tell(first.token, "started");
    const position = first.variant ? 1 : 0;
    const expected = before.map((row) => [...row]);
    expected[position] = [(before[position]?.[0] ?? 0) + 1, (before[position]?.[1] ?? 0) + 1, 0];
    expect(await numbers()).toEqual(expected);
  });

  it("sees both versions when many come", async () => {
    const all = await Promise.all(Array.from({ length: 24 }, () => visit()));
    expect(new Set(all.map((one) => one.variant)).size).toBe(2);
    expect(new Set(all.map((one) => one.cookie)).size).toBe(24);
  });

  it("gets a cookie that works inside another site and says nothing", async () => {
    const response = await open();
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^ab_[0-9a-f]{12}=[0-9a-f-]{36}; Path=\/f; Max-Age=\d+; HttpOnly; /);
    expect(cookie).toContain("SameSite=None; Secure; Partitioned");
  });

  it("sends the variant like any form", async () => {
    let one = await visit();
    while (!one.variant) one = await visit();
    const before = await numbers();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5_000 });
    try {
      const response = await submit(
        new Request(`${ORIGIN}/api/public/webforms/${publicKey}/submissions`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": CHROME },
          body: new URLSearchParams({ _token: one.token, Last_Name: "Kaya", Company: "Deniz" }),
        }),
        { params: Promise.resolve({ publicKey }) },
      );
      expect(response.status, await response.text()).toBe(200);
    } finally {
      vi.useRealTimers();
    }
    const after = await numbers();
    // The page never told it was seen: scripts may be off. The submission counts all the same.
    expect(after[1]).toEqual((before[1] ?? []).map((value) => value + 1));
    expect(after[0]).toEqual(before[0]);
  });
});

describe("others", () => {
  const plain = async (response: Response) => {
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    const html = await response.text();
    expect(html).not.toContain("Hemen ara");
    expect(html).not.toContain("/seen");
  };
  it("who open the direct link see the original", async () => {
    await plain(await open("", { "sec-fetch-dest": "document" }));
  });
  it("that are programs see the original and are not counted", async () => {
    await plain(await open("", { "user-agent": "Mozilla/5.0 (compatible; bingbot/2.0)" }));
    const before = await numbers();
    const one = await visit();
    expect((await tell(one.token, "seen", "curl/8")).status).toBe(204);
    expect((await tell(`${one.token.slice(0, -3)}abc`, "seen")).status).toBe(204);
    expect((await tell(one.token, "won")).status).toBe(400);
    expect(await numbers()).toEqual(before);
  });
  it("whose browser blocks cookies are told apart by address, or see the original", async () => {
    vi.stubEnv("TRUST_PROXY", "");
    await plain(await open("?_ab=1"));
    vi.stubEnv("TRUST_PROXY", "1");
    const shown = async (ip: string) => (await open("?_ab=1", { "x-forwarded-for": ip })).text();
    const tokens = [];
    for (let time = 0; time < 3; time += 1)
      tokens.push(/name="_token" value="([^"]+)"/.exec(await shown("192.0.2.9"))?.[1] ?? "");
    const before = await numbers();
    for (const token of tokens) await tell(token, "seen");
    const sum = (rows: number[][]) => rows.reduce((all, row) => all + (row[0] ?? 0), 0);
    expect(sum(await numbers())).toBe(sum(before) + 1);
  });
  it("who come during a pause see the original, also with a cookie", async () => {
    const one = await visit();
    await view(await settings(act, "POST", { id: test.id, action: "pause" }));
    await plain(await open("", { cookie: one.cookie ?? "" }));
    await view(await settings(act, "POST", { id: test.id, action: "resume" }));
    expect((await visit(one.cookie)).variant).toBe(one.variant);
  });
});
