import path from "node:path";
import { cloneProfile, listProfiles, putFieldPermissions } from "@crm/core/access";
import type { ButtonPlace } from "@crm/core/custom-actions";
import { mergeToken } from "@crm/core/mail/merge";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { expect, it } from "vitest";
import { getRecordService } from "@/lib/records";
import { getWebTabs } from "@/lib/web-tabs";
import { customButtons, layoutsOf } from "./service";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const BUTTONS = path.resolve(__dirname, "../../app/crm/v2.2/settings/custom_buttons");

it("fills the address from the form or the records, as far as the reader may see them", async () => {
  const org = await createTestOrganization();
  const profiles = await listProfiles(org.ctx);
  const standard = profiles.find((row) => row.kind === "standard");
  const profile = await cloneProfile(org.ctx, {
    sourceProfileId: standard?.id as string,
    name: "No amount",
  });
  await putFieldPermissions(org.ctx, {
    profileId: profile.id,
    module: "Deals",
    fields: [{ field: "Amount", access: "hidden" }],
  });
  const member = await addAccessTestMember(org.ctx, { profile: profile.id });
  const records = getRecordService(org.ctx);
  const account = await records.create("Accounts", {
    Account_Name: "Gizli Holding",
    Owner: org.ctx.userId,
  });
  const linked = { module: "Accounts", id: account.id, name: "Gizli Holding" };
  const deal = (name: string, owner: string) =>
    records.create("Deals", {
      Deal_Name: name,
      Stage: "Qualification",
      Amount: 5,
      Closing_Date: "2026-11-30",
      Account_Name: linked,
      Owner: owner,
    });
  const [first, second, foreign] = [
    await deal("Bir", member.ctx.userId),
    await deal("İki", member.ctx.userId),
    await deal("Other", org.ctx.userId),
  ];
  const layoutIds = (await layoutsOf(org.ctx.orgId, "Deals")).map(({ id }) => id);
  const names = ["Deal_Name", "Amount", "Closing_Date", "Account_Name"];
  const make = (place: ButtonPlace) =>
    customButtons().create(org.ctx, "Deals", {
      name: place,
      description: "",
      action: "url",
      url: `https://example.com/?${names.map((n) => `${n}=${mergeToken("Deals", n)}`).join("&")}`,
      webTabId: null,
      functionId: null,
      functionArguments: [],
      kioskId: null,
      encoding: "UTF-8",
      place,
      layoutIds,
      relatedList: null,
      profileIds: [profile.id],
    });
  const [create, edit, mass] = [await make("create"), await make("edit"), await make("mass")];

  async function press(buttonId: string, body: unknown, who = member.headers) {
    const { POST } = await import(path.join(BUTTONS, "[buttonId]/open/route.ts"));
    const headers = new Headers(who);
    headers.set("X-CRM-ORG", org.ctx.orgSlug);
    headers.set("Origin", origin);
    const response: Response = await POST(
      new Request(`${origin}/crm/v2.2/x?module=Deals`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ buttonId }) },
    );
    const answer = await response.json();
    return {
      status: response.status,
      values: answer.address && Object.fromEntries(new URL(answer.address).searchParams),
    };
  }

  // The hidden field stays empty although it was sent, and so does a name sent along by the page.
  const form = { Deal_Name: "Yeni & taslak", Amount: 9, Account_Name: linked, Junk: [{}] };
  expect(await press(create, { record_id: null, form })).toEqual({
    status: 200,
    values: { Deal_Name: "Yeni & taslak", Amount: "", Closing_Date: "", Account_Name: "" },
  });
  expect(
    (await press(edit, { record_id: first.id, form: { Deal_Name: "Taslak" } })).values,
  ).toEqual({ Deal_Name: "Taslak", Amount: "", Closing_Date: "2026-11-30", Account_Name: "" });
  expect((await press(edit, { record_id: foreign.id, form })).status).toBe(404);
  expect((await press(mass, { record_ids: [first.id, second.id] })).values).toMatchObject({
    Deal_Name: "Bir,İki",
  });
  expect((await press(mass, { record_ids: [first.id, foreign.id] })).status).toBe(404);
  expect((await press(mass, { record_ids: "all" })).status).toBe(400);
  // The administrator's profile was not chosen.
  expect((await press(mass, { record_ids: [first.id] }, org.admin.headers)).status).toBe(404);
});

it("shows the button of a web tab to the profiles of that tab", async () => {
  const org = await createTestOrganization();
  const profiles = (await listProfiles(org.ctx)).map(({ id }) => id);
  const member = await addAccessTestMember(org.ctx, {});
  const tab = { name: "Intranet", url: "https://example.com/", parameters: [], folder: "root" };
  const closed = await getWebTabs().create(org.ctx, { ...tab, profileIds: [] });
  const make = (webTabId: string) =>
    customButtons().create(org.ctx, "Leads", {
      name: "Intranet",
      description: "",
      action: "webTab",
      url: "",
      webTabId,
      functionId: null,
      functionArguments: [],
      kioskId: null,
      encoding: "UTF-8",
      place: "row",
      layoutIds: [],
      relatedList: null,
      profileIds: profiles,
    });
  await make(closed.id);
  const seen = async (ctx: typeof org.ctx) =>
    (await customButtons().offered(ctx, "Leads")).map(({ webTabId }) => webTabId);
  expect(await seen(org.ctx)).toEqual([closed.id]);
  expect(await seen(member.ctx)).toEqual([]);
  await getWebTabs().update(org.ctx, closed.id, 1, { ...tab, profileIds: profiles });
  expect(await seen(member.ctx)).toEqual([closed.id]);
  await getWebTabs().remove(org.ctx, closed.id);
  expect(await seen(org.ctx)).toEqual([]);
  const other = await createTestOrganization();
  const foreign = await getWebTabs().create(other.ctx, { ...tab, profileIds: [] });
  await expect(make(foreign.id)).rejects.toMatchObject({ code: "validation" });
});
