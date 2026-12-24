import { setTimeout as wait } from "node:timers/promises";
import type { OrgContext } from "@crm/core";
import { processingRestrictions } from "@crm/core/compliance";
import { optedOutAddresses } from "@crm/core/mail/opt-out";
import { createUnsubscribeToken } from "@crm/core/mail/unsubscribe";
import { UnsubscribeLinkStore } from "@crm/core/mail/unsubscribe-links";
import { createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import { getRecordHistoryService, getRecordService } from "@/lib/records";
import { GET, POST } from "./[token]/route";

const context = (token: string) => ({ params: Promise.resolve({ token }) });
const url = (token: string) => `http://localhost:3000/unsubscribe/${token}`;
const open = (token: string, language = "tr") =>
  GET(new Request(url(token), { headers: { "Accept-Language": language } }), context(token));
const press = (token: string, body = "") =>
  POST(
    new Request(url(token), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept-Language": "en" },
      body,
    }),
    context(token),
  );
const EMAIL = "ayrilan@example.test";
const field = async (ctx: OrgContext, module: string, id: string) =>
  (await getRecordService(ctx).get(module, id)).fields;

async function setup() {
  const { ctx } = await createTestOrganization();
  const records = getRecordService(ctx);
  const lead = await records.create("Leads", {
    Last_Name: "Ayrılankişi",
    Company: "Example",
    Email: EMAIL,
  });
  const contact = await records.create("Contacts", {
    Last_Name: "Ayrılankişi",
    Email: "other@example.test",
    Secondary_Email: EMAIL.toUpperCase(),
  });
  const token = createUnsubscribeToken({ orgId: ctx.orgId, linkId: null, address: EMAIL });
  return { ctx, records, lead: lead.id, contact: contact.id, token };
}

describe("the public page behind an unsubscribe link", () => {
  it("changes nothing when it is opened and names nobody", async () => {
    const { ctx, lead, token } = await setup();
    const answer = await open(token);
    const html = await answer.text();
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toContain("no-store");
    expect(answer.headers.get("x-robots-tag")).toContain("noindex");
    expect(html).toContain('<html lang="tr">');
    expect(html).toContain("Abonelikten Çık");
    expect(html).not.toMatch(/ayrılankişi|ayrilan|example\.test|Leads/i);
    expect((await field(ctx, "Leads", lead)).Email_Opt_Out).not.toBe(true);
    expect(await optedOutAddresses(ctx, [EMAIL])).toEqual([]);
  });

  it("takes the address out on every record that has it, with a line in the history", async () => {
    const { ctx, lead, contact, token } = await setup();
    const done = await press(token);
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("You have been unsubscribed");
    for (const [module, id] of [
      ["Leads", lead],
      ["Contacts", contact],
    ] as const) {
      const fields = await field(ctx, module, id);
      expect(fields).toMatchObject({
        Email_Opt_Out: true,
        Unsubscribed_Mode: "Unsubscribe link",
      });
      expect(Date.parse(String(fields.Unsubscribed_Time))).toBeGreaterThan(Date.now() - 60_000);
    }
    const first = (await field(ctx, "Leads", lead)).Unsubscribed_Time;
    const events = async () =>
      (await getRecordHistoryService(ctx).list("Leads", lead, { perPage: 50 })).events.filter(
        ({ changes }) => changes.some(({ apiName }) => apiName === "Email_Opt_Out"),
      );
    expect(await events()).toMatchObject([{ actor: { name: "Unsubscribe link" } }]);
    // Once more changes nothing and says the same.
    expect((await press(token)).status).toBe(200);
    expect((await field(ctx, "Leads", lead)).Unsubscribed_Time).toBe(first);
    expect(await events()).toHaveLength(1);
    await expect(
      processingRestrictions.assertMail(ctx, { to: [EMAIL.toUpperCase()] }),
    ).rejects.toMatchObject({ messageKey: "mailOptedOut" });
  });

  it("answers a mail program with one click without a page or a redirect", async () => {
    const { ctx, token } = await setup();
    const { id } = await new UnsubscribeLinkStore(ctx).create({
      name: "Bülten",
      redirectUrl: "https://example.test/bye",
    });
    const own = createUnsubscribeToken({ orgId: ctx.orgId, linkId: id, address: EMAIL });
    const answer = await press(own, "List-Unsubscribe=One-Click");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("location")).toBeNull();
    expect(await optedOutAddresses(ctx, [EMAIL])).toEqual([EMAIL]);
    expect((await press(token)).status).toBe(200);
  });

  it("uses the page, the text and the address of the chosen link", async () => {
    const { ctx } = await setup();
    const store = new UnsubscribeLinkStore(ctx);
    const { id } = await store.create({
      name: "Bülten",
      pageText: "Hoşça kal <b>${Organization.Name}</b>",
      redirectUrl: "https://example.test/bye",
    });
    const token = createUnsubscribeToken({ orgId: ctx.orgId, linkId: id, address: EMAIL });
    expect(await (await open(token)).text()).toContain("Hoşça kal &lt;b&gt;");
    const sent = await press(token);
    expect([sent.status, sent.headers.get("location")]).toEqual([303, "https://example.test/bye"]);
    const { id: custom } = await store.create({
      name: "Site",
      pageUrl: "https://example.test/leave?a=1",
    });
    const other = createUnsubscribeToken({ orgId: ctx.orgId, linkId: custom, address: EMAIL });
    const there = await open(other);
    expect(there.status).toBe(302);
    expect(there.headers.get("location")).toBe(
      `https://example.test/leave?a=1&unsubscribe=${other}`,
    );
    // A link in an old message keeps working after it was deleted here.
    await store.remove(custom);
    expect((await open(other)).status).toBe(200);
  });

  it("gives one answer to every token that opens nothing", async () => {
    const { ctx, token } = await setup();
    const strange = createUnsubscribeToken({
      orgId: "0199a000-0000-7000-8000-000000000000",
      linkId: null,
      address: EMAIL,
    });
    const broken = `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
    const pages = await Promise.all(
      ["x", broken, strange].map(async (one) => {
        const [shown, pressed] = [await open(one, "en"), await press(one)];
        expect([shown.status, pressed.status]).toEqual([404, 404]);
        return shown.text();
      }),
    );
    expect(new Set(pages).size).toBe(1);
    expect(await optedOutAddresses(ctx, [EMAIL])).toEqual([]);
  });

  it("stops answering a visitor who asks too often", async () => {
    const { token } = await setup();
    let last = 200;
    for (let n = 0; n < 250 && last === 200; n += 1) last = (await open(token)).status;
    expect(last).toBe(404);
  });
});

describe("the mark on records", () => {
  const eventually = async (check: () => Promise<void>) => {
    for (let n = 0; ; n += 1)
      try {
        return await check();
      } catch (error) {
        if (n > 50) throw error;
        await wait(50);
      }
  };

  it("belongs to the address: set, inherited and cleared on all records together", async () => {
    const { ctx, records, lead, contact } = await setup();
    await records.update("Leads", lead, { Email_Opt_Out: true });
    await eventually(async () =>
      expect(await field(ctx, "Contacts", contact)).toMatchObject({
        Email_Opt_Out: true,
        Unsubscribed_Mode: "Manual",
      }),
    );
    await records.update("Contacts", contact, { Email_Opt_Out: false });
    await eventually(async () =>
      expect(await field(ctx, "Leads", lead)).toMatchObject({
        Email_Opt_Out: false,
        Unsubscribed_Mode: null,
        Unsubscribed_Time: null,
      }),
    );
    expect(await optedOutAddresses(ctx, [EMAIL])).toEqual([]);
  });

  it("comes to a new record of somebody who has unsubscribed, and goes when it is cleared", async () => {
    const { ctx, records, token } = await setup();
    await press(token);
    const { id } = await records.create("Leads", {
      Last_Name: "Sonradan",
      Company: "Example",
      Email: EMAIL,
    });
    await eventually(async () =>
      expect((await field(ctx, "Leads", id)).Unsubscribed_Mode).toBe("Unsubscribe link"),
    );
    await records.update("Leads", id, { Email_Opt_Out: false });
    await eventually(async () => expect(await optedOutAddresses(ctx, [EMAIL])).toEqual([]));
  });
});

describe("links of an organization", () => {
  it("have one name each, valid addresses and a protected ready link", async () => {
    const { ctx } = await setup();
    const store = new UnsubscribeLinkStore(ctx);
    const { id } = await store.create({ name: "Bülten" });
    await expect(store.create({ name: "bülten" })).rejects.toMatchObject({
      fieldErrors: { name: [expect.anything()] },
    });
    for (const bad of [
      "javascript:alert(1)",
      "//example.test",
      "https://user:secret@example.test",
      "example.test",
      "https:\\\\example.test",
    ])
      await expect(store.create({ name: "x", redirectUrl: bad })).rejects.toMatchObject({
        fieldErrors: { redirectUrl: [expect.anything()] },
      });
    await expect(store.update(id, { name: "Yeni", revision: 7 })).rejects.toMatchObject({
      messageKey: "unsubscribeLinkChanged",
    });
    await store.update(id, { name: "Yeni", revision: 1 });
    await expect(store.remove("default")).rejects.toMatchObject({ code: "not_found" });
    expect((await store.list()).map(({ name }) => name)).toEqual(["", "Yeni"]);
    const { ctx: stranger } = await createTestOrganization();
    await expect(new UnsubscribeLinkStore(stranger).remove(id)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
