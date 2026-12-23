import path from "node:path";
import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, throughChannel } from "@crm/core/access";
import { setClientCodeEnabled } from "@crm/core/client-code";
import {
  complianceSettings,
  healthSettings,
  saveComplianceSettings,
  saveHealthSettings,
  setStopped,
} from "@crm/core/compliance";
import { type HealthInput, NO_HEALTH } from "@crm/core/compliance/model";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import { mergeToken } from "@crm/core/mail/merge";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { getTransferService } from "@/lib/api/transfer-route";
import { answerCall, getClientScripts, keptBack } from "@/lib/client-code";
import { getFeedService } from "@/lib/feeds";
import { getFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { ownMeetings } from "@/modules/calendar/calendar-transfer";
import { customLinks } from "./custom-actions/service";
import { answerQuery } from "./developer/queries";

// The application's own wiring of every way out: what a health field (Pulse) and a record that is
// locked for processing (Silent) tell a program, a file and somebody else's code (ADR 0042).

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const APP = path.resolve(__dirname, "../app/crm/v2.2");
/** Long enough not to turn up in an id or a time by chance. */
const PULSE = 61_006_100;

type Organization = Awaited<ReturnType<typeof createTestOrganization>>;
let org: Organization;
let ctx: OrgContext;
/** May open the free record, and nobody else's. */
let member: Awaited<ReturnType<typeof addAccessTestMember>>;
/** Has no right to any record of the others. */
let stranger: Awaited<ReturnType<typeof addAccessTestMember>>;
let free: string;
let silent: string;
let script: string;
let link: string;

const limit = async (changes: Partial<HealthInput>) => {
  const { revision: _, ...off } = NO_HEALTH;
  await saveHealthSettings(
    ctx,
    { ...off, enabled: true, ...changes },
    (await healthSettings(ctx)).revision,
  );
};

/** One request of the REST API, as a page of the application or as a program sends it. */
async function request(
  file: string,
  sentBy: "page" | "program",
  params: Record<string, string>,
  { headers: session = org.admin.headers, body = null as unknown, query = "" } = {},
) {
  const route = await import(/* @vite-ignore */ path.join(APP, file, "route.ts"));
  const headers = new Headers(session);
  headers.set("X-CRM-ORG", ctx.orgSlug);
  headers.set("Origin", origin);
  if (sentBy === "page") headers.set("Sec-Fetch-Site", "same-origin");
  const method = body === null ? "GET" : "POST";
  const response: Response = await route[method](
    new Request(`${origin}/crm/v2.2/x${query}`, {
      method,
      headers,
      ...(body === null ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: response.status, text: await response.text() };
}

beforeAll(async () => {
  org = await createTestOrganization();
  ctx = org.ctx;
  const records = getRecordService(ctx);
  await records.create("Leads", { Last_Name: "Before", Company: "Example" });
  await addTestFields(ctx, "Leads", [
    { ...fieldBase, apiName: "Pulse", label: "Pulse", dataType: "integer", health: true },
  ]);
  const standard = (await listProfiles(ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(ctx, { sourceProfileId: standard?.id as string, name: "S" });
  member = await addAccessTestMember(ctx, { profile: profile.id });
  stranger = await addAccessTestMember(ctx, { profile: profile.id });
  const lead = async (Last_Name: string) =>
    (
      await records.create("Leads", {
        ...{ Last_Name, Company: "Example", Pulse: PULSE },
        Owner: member.ctx.userId,
      })
    ).id;
  free = await lead("Free");
  silent = await lead("Silent");
  await records.update("Leads", free, { Pulse: PULSE + 1 });
  await records.update("Leads", free, { Pulse: PULSE });
  const { revision, ...compliance } = await complianceSettings(ctx);
  await saveComplianceSettings(ctx, { ...compliance, enabled: true, modules: ["Leads"] }, revision);
  await setStopped(ctx, "Leads", silent, true);

  await setClientCodeEnabled(ctx, true);
  const scriptInput = { name: "Reader", description: "", module: "Leads", page: "detail" };
  script = (
    await getClientScripts().create(ctx, {
      ...scriptInput,
      ...{ event: "load", field: null, code: "return;" },
    })
  ).id;
  link = await customLinks().create(ctx, "Leads", {
    ...{ name: "Outside", description: "", encoding: "UTF-8" as const },
    url: `https://example.com/?name=${mergeToken("Leads", "Last_Name")}&pulse=${mergeToken("Leads", "Pulse")}`,
    profileIds: (await listProfiles(ctx)).map(({ id }) => id),
  });
}, 120_000);

describe("the REST API", () => {
  const record = (sentBy: "page" | "program", recordId: string, headers = org.admin.headers) =>
    request("[module]/[recordId]", sentBy, { module: "Leads", recordId }, { headers });

  it("leaves out health fields for programs and nobody else", async () => {
    await limit({});
    expect((await record("program", free)).text).toContain(String(PULSE));
    await limit({ api: true });
    for (const headers of [org.admin.headers, member.headers]) {
      const answer = await record("program", free, headers);
      expect(answer.status).toBe(200);
      expect(answer.text).not.toContain("Pulse");
      // The page of the application goes on showing it.
      expect((await record("page", free, headers)).text).toContain(`"Pulse":${PULSE}`);
    }
    expect((await record("program", free, stranger.headers)).status).toBe(404);
  });

  it("neither gives nor lists a locked record to programs", async () => {
    await limit({});
    expect((await record("page", silent)).status).toBe(200);
    const refused = await record("program", silent);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.text).toContain("locked");
    // Who may not see it anyway learns nothing about the lock.
    const unknown = await record("program", silent, stranger.headers);
    expect(unknown.status).toBe(404);
    expect(unknown.text).not.toContain("locked");
  });

  it("tells no old values through the feeds", async () => {
    const events = () => getFeedService(ctx).listForRecord("Leads", free, {});
    await limit({ api: true });
    expect(JSON.stringify(await events())).toContain(String(PULSE + 1));
    const told = JSON.stringify(await throughChannel("api", events));
    expect(told).not.toContain(String(PULSE + 1));
    expect(told).not.toContain("Pulse");
  });
});

describe("code of somebody else", () => {
  const outside = { thirdParty: true };
  const asked = async (...query: unknown[]) =>
    answerCall(ctx, { source: { kind: "script", id: script }, request: query });

  it("reads nothing kept back through a client script", async () => {
    await limit({});
    expect(JSON.stringify(await asked("get", "Leads", free))).toContain(String(PULSE));
    await limit(outside);
    expect(JSON.stringify(await asked("get", "Leads", free))).not.toContain("Pulse");
    const locked = await asked("get", "Leads", silent).then(
      (answer) => JSON.stringify(answer),
      (error: Error) => error.message,
    );
    expect(locked).not.toContain("Silent");
  });

  it("hears from the page what it must not hand to its scripts", async () => {
    await limit(outside);
    expect(await keptBack(ctx, "Leads")).toEqual({ fields: ["Pulse"], records: [silent] });
    // Only what the person could open is named at all.
    expect((await keptBack(member.ctx, "Leads")).records).toEqual([silent]);
    expect((await keptBack(stranger.ctx, "Leads")).records).toEqual([]);
    await limit({});
    expect((await keptBack(ctx, "Leads")).fields).toEqual([]);
  });

  it("gets nothing kept back out of a query", async () => {
    const query = (text: string, who = ctx) => answerQuery(who, text, {});
    await limit(outside);
    const names = "select Last_Name from Leads where Company = 'Example' order by Last_Name";
    expect((await query(names)).rows).toEqual([["Before"], ["Free"]]);
    expect((await query(names, stranger.ctx)).rows).toEqual([]);
    await expect(query("select Pulse from Leads")).rejects.toThrow();
    await expect(query("select Last_Name from Leads where Pulse > 1")).rejects.toThrow();
    await limit({});
    expect((await query("select Pulse from Leads where Pulse > 1")).rows).toEqual([[PULSE]]);
  });

  it("gets nothing kept back in a function", async () => {
    const run = async (id: string, by = ctx) => {
      const made = await getFunctions().create(ctx, {
        ...{ name: `F ${Math.random()}`, apiName: `f_${Date.now()}_${id.slice(-4)}` },
        ...{ description: "", category: "standalone" },
      });
      const code = `return crm.get("Leads", "${id}");`;
      const fn = await getFunctions().save(ctx, made.id, { code, arguments: [] }, made.revision);
      return JSON.stringify(await getFunctions().test(by, fn.id, fn, {}));
    };
    await limit({});
    expect(await run(free)).toContain(`"Pulse":${PULSE}`);
    await limit(outside);
    const answer = await run(free);
    expect(answer).toContain("Free");
    expect(answer).not.toContain("Pulse");
    expect(await run(silent)).not.toContain("Silent");
  });

  it("gets nothing kept back in a custom address", async () => {
    const open = (recordId: string, headers = member.headers) =>
      request(
        "settings/custom_links/[linkId]/open",
        "page",
        { linkId: link },
        { headers, body: { record_id: recordId }, query: "?module=Leads" },
      );
    await limit({});
    expect((await open(free)).text).toContain(`name=Free&pulse=${PULSE}`);
    await limit(outside);
    expect((await open(free)).text).toContain('name=Free&pulse="');
    const locked = await open(silent);
    expect(locked.status).toBeGreaterThanOrEqual(400);
    expect((await open(silent, stranger.headers)).status).toBe(404);
  });
});

describe("files", () => {
  const exported = async (who: OrgContext) => {
    const service = getTransferService();
    const job = await service.runExport(who, { module: "Leads", fields: "all" });
    return new Response((await service.downloadExport(who, job.id)).body).text();
  };

  it("lack health fields and locked records", async () => {
    await limit({});
    const before = await exported(ctx);
    expect(before).toContain("Pulse");
    expect(before).not.toContain("Silent");
    await limit({ export: true });
    const after = await exported(ctx);
    expect(after).toContain("Free");
    expect(after).not.toContain("Pulse");
    await expect(exported(stranger.ctx).then((text) => text.includes("Free"))).resolves.toBe(false);
  });

  it("lack health fields of meetings in a calendar file", async () => {
    await getRecordService(ctx).create("Events", {
      ...{ Event_Title: "Check-up", Description: "Pressure 180", Owner: ctx.userId },
      Meeting_Venue__s: "Client location",
      Start_DateTime: "2027-01-05T07:00:00.000Z",
      End_DateTime: "2027-01-05T08:00:00.000Z",
    });
    const { readFieldId, patchHealth } = await meetingField();
    await patchHealth(await readFieldId("Description"));
    const read = () =>
      throughChannel("export", () => ownMeetings(getRecordService(ctx))).then(JSON.stringify);
    await limit({});
    expect(await read()).toContain("Pressure 180");
    await limit({ export: true });
    const file = await read();
    expect(file).toContain("Check-up");
    expect(file).not.toContain("Pressure 180");
  });
});

/** Marks a field of meetings the way the layout editor does. */
async function meetingField() {
  const { CustomizationService } = await import("@crm/core/customization");
  const { fixtureCustomizationPort } = await import(
    "@crm/core/records/fixture/metadata-projection"
  );
  const port = fixtureCustomizationPort();
  return {
    readFieldId: async (apiName: string) =>
      (await port.readEffective(ctx.orgId, "Events")).fields.find((f) => f.apiName === apiName)
        ?.id as string,
    patchHealth: (fieldId: string) =>
      new CustomizationService(ctx, port, true).execute(
        "Events",
        {
          expectedRevision: port.revision(ctx.orgId, "Events"),
          command: { type: "field.patch", fieldId, properties: { health: true } },
        },
        ["field.patch"],
      ),
  };
}
