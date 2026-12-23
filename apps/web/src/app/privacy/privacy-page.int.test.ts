import {
  complianceSettings,
  makeLink,
  recordPrivacy,
  saveComplianceSettings,
  setBasis,
} from "@crm/core/compliance";
import { type ComplianceInput, NO_COMPLIANCE } from "@crm/core/compliance/model";
import { createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import { getRecordService } from "@/lib/records";
import { GET, POST } from "./[token]/route";

const { revision: _revision, ...OFF } = NO_COMPLIANCE;
const context = (token: string) => ({ params: Promise.resolve({ token }) });
const url = (token: string) => `http://localhost:3000/privacy/${token}`;
const open = (token: string, language = "tr") =>
  GET(new Request(url(token), { headers: { "Accept-Language": language } }), context(token));
const answer = (token: string, body: string) =>
  POST(
    new Request(url(token), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept-Language": "tr" },
      body,
    }),
    context(token),
  );

async function person(changes: Partial<ComplianceInput> = {}) {
  const { ctx } = await createTestOrganization();
  await saveComplianceSettings(
    ctx,
    { ...OFF, enabled: true, modules: ["Leads"], ...changes },
    (await complianceSettings(ctx)).revision,
  );
  const { id } = await getRecordService(ctx).create("Leads", {
    Last_Name: "Gizlikişi",
    Company: "Example",
    Email: "gizlikisi@example.test",
  });
  await setBasis(ctx, "Leads", [id], "consent");
  return { ctx, id };
}

describe("the public page of a person", () => {
  it("asks for consent without naming the person and takes one answer", async () => {
    const { ctx, id } = await person();
    const { token } = await makeLink(ctx, "Leads", id, { purpose: "consent", language: "tr" });
    const page = await open(token, "en");
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toContain("no-store");
    expect(page.headers.get("x-robots-tag")).toContain("noindex");
    // The language of the link, not of the browser.
    expect(html).toContain('<html lang="tr">');
    expect(html).toContain("Onaylıyorum");
    expect(html).not.toMatch(/gizlikişi|gizlikisi|Leads/i);
    expect((await answer(token, "")).status).toBe(400);
    const taken = await answer(token, "answer=agree&channel=email&channel=fax");
    expect(taken.status).toBe(200);
    expect(await taken.text()).toContain("Onayınız kaydedildi");
    expect((await recordPrivacy(ctx, "Leads", id))?.consent).toMatchObject({
      state: "obtained",
      channels: ["email"],
    });
  });

  it("answers every link that opens nothing in the same way", async () => {
    const { ctx, id } = await person();
    const used = await makeLink(ctx, "Leads", id, { purpose: "consent", language: "tr" });
    await answer(used.token, "answer=refuse");
    const gone = await makeLink(ctx, "Leads", id, {
      purpose: "request",
      types: ["access"],
      language: "tr",
    });
    await getRecordService(ctx).delete("Leads", [id]);
    const answers = await Promise.all(
      [used.token, gone.token, "x".repeat(43), "short"].map(async (token) => {
        const page = await open(token);
        const posted = await answer(token, "answer=agree&type=access");
        return [page.status, await page.text(), posted.status, await posted.text()];
      }),
    );
    expect(new Set(answers.map((one) => JSON.stringify(one))).size).toBe(1);
    expect(answers[0]?.[0]).toBe(404);
  });

  it("takes requests as text and writes what an administrator typed as text", async () => {
    const form = { ...OFF.forms.en, purpose: "<img src=x onerror=alert(1)>" };
    const { ctx, id } = await person({ forms: { ...OFF.forms, en: form } });
    const consent = await makeLink(ctx, "Leads", id, { purpose: "consent", language: "en" });
    expect(await (await open(consent.token)).text()).toContain("&lt;img src=x");
    const { token } = await makeLink(ctx, "Leads", id, {
      purpose: "request",
      types: ["export", "delete"],
      language: "en",
    });
    const html = await (await open(token)).text();
    expect(html).toContain("I want my data deleted");
    expect(html).not.toContain("I want my data corrected");
    expect((await answer(token, "note=x")).status).toBe(400);
    const sent = await answer(token, "type=delete&note=%3Cb%3EPlease%3C%2Fb%3E");
    expect(await sent.text()).toContain("Your request was sent");
    expect((await recordPrivacy(ctx, "Leads", id))?.requests).toMatchObject([
      { type: "delete", via: "link", note: "<b>Please</b>", createdBy: null },
    ]);
  });
});
