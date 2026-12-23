import path from "node:path";
import { cloneProfile, listProfiles, putFieldPermissions } from "@crm/core/access";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import { mergeToken } from "@crm/core/mail/merge";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { expect, it } from "vitest";
import { getRecordService } from "@/lib/records";
import { customLinks } from "./service";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const LINKS = path.resolve(__dirname, "../../app/crm/v2.2/settings/custom_links");

async function call(
  session: { headers: Headers; slug: string },
  method: "GET" | "POST",
  key: string,
  module: string,
  linkId = "",
  body?: unknown,
) {
  const route = await import(/* @vite-ignore */ path.join(LINKS, key, "route.ts"));
  const headers = new Headers(session.headers);
  headers.set("X-CRM-ORG", session.slug);
  headers.set("Origin", origin);
  const response: Response = await route[method](
    new Request(`${origin}/crm/v2.2/x?module=${module}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ linkId }) },
  );
  return { status: response.status, body: await response.json() };
}

it("opens a link with the reader's own view of the record", async () => {
  const org = await createTestOrganization();
  const slug = org.ctx.orgSlug;
  const standard = (await listProfiles(org.ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(org.ctx, {
    sourceProfileId: standard?.id as string,
    name: "No revenue",
  });
  await putFieldPermissions(org.ctx, {
    profileId: profile.id,
    module: "Deals",
    fields: [{ field: "Amount", access: "hidden" }],
  });
  const member = await addAccessTestMember(org.ctx, { profile: profile.id });
  const outsider = await addAccessTestMember(org.ctx, {});
  await addTestFields(org.ctx, "Deals", [
    {
      ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true, apiName: "Partners" },
      ...{ label: "Partners", dataType: "multiselectlookup", relatedLabel: "Partner of" },
      lookup: { module: "Contacts" },
    },
  ]);
  const records = getRecordService(org.ctx);
  const partner = async (Last_Name: string, Owner: string) => ({
    module: "Contacts" as const,
    id: (await records.create("Contacts", { Last_Name, Owner })).id,
  });
  const account = await records.create("Accounts", {
    Account_Name: "Gizli Holding",
    Owner: org.ctx.userId,
  });
  const deal = await records.create("Deals", {
    Deal_Name: "Teklif & Şart",
    Stage: "Qualification",
    Amount: 1234.5,
    Closing_Date: "2026-11-30",
    Account_Name: { module: "Accounts", id: account.id, name: "Gizli Holding" },
    Partners: [await partner("Alpha", member.ctx.userId), await partner("Secret", org.ctx.userId)],
    Owner: member.ctx.userId,
  });
  const foreign = await records.create("Deals", {
    Deal_Name: "Other",
    Stage: "Qualification",
    Amount: 1,
    Account_Name: { module: "Accounts", id: account.id, name: "Gizli Holding" },
    Closing_Date: "2026-11-30",
    Owner: org.ctx.userId,
  });
  const names = ["Deal_Name", "Amount", "Closing_Date", "Account_Name", "Partners", "Owner", "id"];
  const link = {
    name: "Offer",
    description: "",
    url: `https://example.com/?${names.map((n) => `${n}=${mergeToken("Deals", n)}`).join("&")}`,
    encoding: "UTF-8" as const,
    profileIds: [profile.id, (await listProfiles(org.ctx))[0]?.id as string],
  };
  const id = await customLinks().create(org.ctx, "Deals", link);
  const admin = { headers: org.admin.headers, slug };
  const reader = { headers: member.headers, slug };
  const other = { headers: outsider.headers, slug };

  const list = await call(reader, "GET", "", "Deals");
  expect(list.status, JSON.stringify(list.body)).toBe(200);
  expect(list.body.data).toEqual([{ id, name: "Offer", description: "", opensTab: true }]);
  expect((await call(other, "GET", "", "Deals")).body.data).toEqual([]);

  const open = (who: typeof admin, recordId: string) =>
    call(who, "POST", "[linkId]/open", "Deals", id, { record_id: recordId });
  const values = async (who: typeof admin) => {
    const { body, status } = await open(who, deal.id);
    expect(status, JSON.stringify(body)).toBe(200);
    return Object.fromEntries(new URL(body.address).searchParams);
  };
  const seen = {
    Deal_Name: "Teklif & Şart",
    Closing_Date: "2026-11-30",
    Owner: member.user.name,
    id: deal.id,
  };
  expect(await values(admin)).toEqual({
    ...seen,
    Amount: "1234.5",
    Account_Name: "Gizli Holding",
    Partners: "Alpha, Secret",
  });
  // Neither the hidden field nor the names of records of someone else.
  expect(await values(reader)).toEqual({
    ...seen,
    Amount: "",
    Account_Name: "",
    Partners: "Alpha",
  });
  expect((await open(other, deal.id)).status).toBe(404);
  expect((await open(reader, foreign.id)).status).toBe(404);
  expect((await open(reader, "")).status).toBe(404);
});
