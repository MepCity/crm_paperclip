import type { OrgContext } from "@crm/core";
import { removeMember, withOrg } from "@crm/core";
import { cloneProfile, listProfiles, putFieldPermissions } from "@crm/core/access";
import type { AppError, ValidationError } from "@crm/core/errors";
import { PostgresJobQueue } from "@crm/core/jobs";
import {
  countUnseen,
  customKey,
  listNotifications,
  recordSignals,
  SIGNAL_LIMITS,
  Signals,
} from "@crm/core/signals";
import {
  addAccessTestMember,
  addTestMember,
  createTestOrganization,
  runDueJobs,
} from "@crm/core/testing";
import { createRenderToken, createWebformService, submitWebform } from "@crm/core/webforms";
import { expect, it } from "vitest";
import * as raiseRoute from "@/app/crm/v2.2/signals/notifications/route";
import { webformAutomation } from "@/lib/automation";
import { getFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { scoringRules } from "@/lib/scoring-rules";
import { getSignals, signalReader } from "@/lib/signals";
import { jobCatalog } from "@/server/automation/queue";
import { jobHandlers } from "@/server/automation/runtime";

/** A statement with ids in it; this workspace has no query builder of its own. */
const sql = (parts: TemplateStringsArray, ...ids: string[]) =>
  parts.reduce((text, part, at) => `${text}'${ids[at - 1]}'${part}`);

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const problem = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: AppError) =>
      error.code === "validation" ? (error as ValidationError).fieldErrors : error.code,
  );

const bell = async (ctx: OrgContext) => {
  const { items } = await listNotifications(ctx, () => signalReader(ctx), { kind: "signal" });
  return items.flatMap(({ signal }) => (signal ? [signal] : []));
};
const sources = async (ctx: OrgContext) => (await bell(ctx)).map(({ source }) => source);
const unseen = async (ctx: OrgContext) => (await countUnseen(ctx, () => signalReader(ctx))).count;

async function setup() {
  const { ctx, admin } = await createTestOrganization();
  const member = (await addAccessTestMember(ctx)).ctx;
  const records = getRecordService(ctx);
  const contact = (Owner = member.userId, more = {}) =>
    records.create("Contacts", { Last_Name: "Yılmaz", Owner, ...more });
  /** The worker's own round, some seconds from now. */
  const work = (seconds = 10) =>
    runDueJobs({
      queue: new PostgresJobQueue(
        jobCatalog,
        () => Date.now() + seconds * 1000,
        () => 1,
      ),
      catalog: jobCatalog,
      handlers: jobHandlers(),
      organizationId: ctx.orgId,
    });
  const turn = (source: string, enabled: boolean, alsoNotify: unknown[] = []) =>
    getSignals().saveSettings(ctx, [{ source, enabled, alsoNotify }]);
  return { ctx, admin, member, records, contact, work, turn };
}

const missed = (contactId: string, Owner: string) => ({
  Owner,
  Subject: "Geri ara",
  Call_Type: "Missed",
  Call_Start_Time: "2026-12-23T10:00:00+03:00",
  Who_Id: { module: "Contacts", id: contactId },
});

it("tells the owner of the record, once, through the bell", async () => {
  const { ctx, member, records, contact, work } = await setup();
  const { id } = await contact();
  const call = await records.create("Calls", missed(id, member.userId));
  await work();
  const [signal, ...more] = await bell(member);
  expect(more).toEqual([]);
  expect(signal).toMatchObject({
    source: "call_missed",
    record: { module: "Contacts", id, name: "Yılmaz" },
    cause: { module: "Calls", id: call.id, name: "Geri ara" },
  });
  // The person who did it hears nothing, and a second delivery adds nothing.
  expect(await bell(ctx)).toEqual([]);
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE signals SET delivered_at = NULL WHERE organization_id = ${ctx.orgId}`),
  );
  // What a crash left without a job is found by the sweep.
  expect(await getSignals().deliver(ctx.orgId)).toBe(1);
  expect(await bell(member)).toHaveLength(1);
  expect(await unseen(member)).toBe(1);
  // A later change of the call is no second missed call.
  await records.update("Calls", call.id, { Subject: "Yine ara" });
  await getSignals().deliver(ctx.orgId);
  expect(await bell(member)).toHaveLength(1);
});

it("recognises what customers did in every source", async () => {
  const { ctx, member, records, contact, turn, work } = await setup();
  await turn("case_commented", true);
  await turn("note_added", true);
  const { id } = await contact();
  const Related_To = { module: "Contacts", id };
  const made = await records.create("Cases", {
    Subject: "Pompa",
    Case_Origin: "Phone",
    Status: "New",
    Related_To,
    Owner: member.userId,
  });
  await records.update("Cases", made.id, { Status: "Escalated" });
  await records.update("Cases", made.id, { Add_Comment: "Bakıyoruz" });
  await records.create("Notes", {
    Note_Content: "Aradım",
    Owner: member.userId,
    Parent_Id: { module: "Contacts", id },
  });
  await work();
  expect(await sources(member)).toEqual([
    "note_added",
    "case_commented",
    "case_escalated",
    "case_created",
  ]);
  const page = await recordSignals(member, () => signalReader(member), { module: "Contacts", id });
  expect(page.signals.map(({ source }) => source)).toEqual([
    "note_added",
    "case_commented",
    "case_escalated",
    "case_created",
  ]);
  expect(await bell(ctx)).toEqual([]);
});

it("shows a signal only while the person may see its record", async () => {
  const { ctx, member, records, contact, work } = await setup();
  const { id } = await contact();
  await records.create("Calls", missed(id, member.userId));
  await work();
  expect(await unseen(member)).toBe(1);
  const other = (await addAccessTestMember(ctx)).ctx;
  await records.update("Contacts", id, { Owner: other.userId });
  expect(await bell(member)).toEqual([]);
  expect(await unseen(member)).toBe(0);
  const [stored] = (await listNotifications(ctx, () => signalReader(ctx), {})).items;
  expect(stored).toBeUndefined();
  const page = (reader: OrgContext) =>
    recordSignals(reader, () => signalReader(reader), { module: "Contacts", id });
  expect(await problem(page(member))).toBe("not_found");
  // The call still belongs to somebody else, so the new owner of the contact does not learn of it.
  expect((await page(other)).signals).toEqual([]);
  expect((await page(ctx)).signals).toHaveLength(1);
});

it("hides a signal that would give a hidden field away", async () => {
  const { ctx, records, contact, work } = await setup();
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  const profile = (await cloneProfile(ctx, { sourceProfileId: standard?.id ?? "", name: "Destek" }))
    .id;
  const member = (await addAccessTestMember(ctx, { profile })).ctx;
  const { id } = await contact(member.userId);
  const made = await records.create("Cases", {
    Subject: "Pompa",
    Case_Origin: "Phone",
    Status: "New",
    Related_To: { module: "Contacts", id },
    Owner: member.userId,
  });
  await records.update("Cases", made.id, { Status: "Escalated" });
  await work();
  expect(await sources(member)).toEqual(["case_escalated", "case_created"]);
  await putFieldPermissions(ctx, {
    profileId: profile,
    module: "Cases",
    fields: [{ field: "Status", access: "hidden" }],
  });
  expect(await sources(member)).toEqual(["case_created"]);
  expect(await unseen(member)).toBe(1);
});

it("follows the settings of the administrator and the wishes of each person", async () => {
  const { ctx, member, records, contact, turn, work } = await setup();
  const second = (await addTestMember(ctx, "admin")).ctx;
  const { id } = await contact();
  expect(await problem(getSignals().settings(member))).toBe("permission_denied");
  expect(await problem(getSignals().saveSettings(member, []))).toBe("permission_denied");
  await turn("call_missed", false);
  await records.create("Calls", missed(id, member.userId));
  await work();
  expect(await sources(member)).toEqual([]);
  const [change] = await turn("call_missed", true, [{ kind: "user", id: second.userId }]);
  expect(change?.before.enabled).toBe(false);
  expect(
    await problem(turn("call_missed", true, [{ kind: "user", id: crypto.randomUUID() }])),
  ).toEqual({ call_missed: ["recipient"] });
  await getSignals().saveMuted(member, ["call_missed", "nonsense"]);
  await records.create("Calls", missed(id, member.userId));
  await work();
  expect(await sources(member)).toEqual([]);
  expect(await sources(second)).toEqual(["call_missed"]);
  const mine = (await getSignals().choices(member)).filter(({ muted }) => muted);
  expect(mine.map(({ source }) => source)).toEqual(["call_missed"]);
});

it("keeps a signal of our own at hand once it was on", async () => {
  const { ctx, turn } = await setup();
  const ours = async () => (await getSignals().settings(ctx)).ours;
  expect(await ours()).not.toContain("webform_submitted");
  await turn("webform_submitted", true);
  await turn("webform_submitted", false);
  expect(await ours()).toContain("webform_submitted");
  const [again] = await turn("webform_submitted", true);
  expect(again).toMatchObject({ before: { enabled: false }, after: { enabled: true } });
});

it("keeps the wish of each person for a signal while it is off", async () => {
  const { member, turn } = await setup();
  const mutedOf = async () =>
    (await getSignals().choices(member)).flatMap(({ source, muted }) => (muted ? [source] : []));
  await turn("portal_added", true);
  await getSignals().saveMuted(member, ["portal_added"]);
  await turn("portal_added", false);
  // The page sends only the signals that it lists.
  await getSignals().saveMuted(member, ["call_missed"]);
  expect(await mutedOf()).toEqual(["call_missed"]);
  await turn("portal_added", true);
  expect((await mutedOf()).sort()).toEqual(["call_missed", "portal_added"]);
  await getSignals().saveMuted(member, []);
  expect(await mutedOf()).toEqual([]);
});

const post = (admin: { headers: Headers }, ctx: OrgContext, signals: unknown) => {
  const headers = new Headers(admin.headers);
  headers.set("X-CRM-ORG", ctx.orgSlug);
  headers.set("Origin", origin);
  headers.set("Content-Type", "application/json");
  return raiseRoute.POST(
    new Request(`${origin}/crm/v2.2/signals/notifications`, {
      method: "POST",
      headers,
      body: JSON.stringify({ signals }),
    }),
    {},
  );
};

it("raises signals of an administrator's own over the REST API", async () => {
  const { ctx, admin, member, contact, work } = await setup();
  const { id } = await contact(member.userId, { Email: "ayse@example.com" });
  const shop = await getSignals().createDefinition(ctx, {
    label: "Sipariş verdi",
    service: "Mağaza",
  });
  expect(shop.namespace).toBe("magaza.siparis_verdi");
  expect(
    await problem(
      getSignals().createDefinition(ctx, { label: "sipariş verdi", service: "Mağaza" }),
    ),
  ).toEqual({ label: ["taken"] });
  const body = {
    signal_namespace: shop.namespace,
    email: "AYSE@example.com",
    subject: "Yeni sipariş",
    message: "*3* ürün",
    request_id: "order-1",
    actions: [{ type: "link", open_in: "tab", display_name: "Aç", url: "https://shop.test/1" }],
  };
  const first = await post(admin, ctx, [body]);
  expect(first.status).toBe(201);
  // The same request again raises nothing new.
  const again = await post(admin, ctx, [body]);
  expect((await again.json()).signals[0].details.id).toBe(
    (await first.json()).signals[0].details.id,
  );
  const mixed = await post(admin, ctx, [
    { ...body, request_id: undefined, email: undefined, id },
    { ...body, email: "nobody@example.com" },
    { ...body, actions: [{ ...body.actions[0], url: "javascript:alert(1)" }] },
    { ...body, signal_namespace: "a.b" },
    { ...body, id },
  ]);
  expect(mixed.status).toBe(207);
  const answers = (await mixed.json()).signals as { status: string; details: object }[];
  expect(answers.map(({ status }) => status)).toEqual([
    "success",
    "error",
    "error",
    "error",
    "error",
  ]);
  expect((await post(admin, ctx, [])).status).toBe(400);
  await work();
  const [signal, ...more] = await bell(member);
  expect(more).toHaveLength(1);
  expect(signal).toMatchObject({
    source: customKey(shop.id),
    custom: { label: "Sipariş verdi", service: "Mağaza", hasIcon: false },
    record: { module: "Contacts", id },
    subject: "Yeni sipariş",
  });
  // Deleting the signal takes everything of it along.
  await getSignals().deleteDefinition(ctx, shop.id);
  expect(await bell(member)).toEqual([]);
  expect(await unseen(member)).toBe(0);
});

it("keeps a picture only when it is one", async () => {
  const { ctx } = await setup();
  const data = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString("base64")}`;
  const png = Buffer.from("89504e470d0a1a0a00", "hex");
  const make = (label: string, icon: string) =>
    getSignals().createDefinition(ctx, { label, service: "Mağaza", icon });
  const { id } = await make("Bir", data("image/png", png));
  expect(await getSignals().icon(ctx, id)).toEqual({ type: "image/png", bytes: png });
  for (const icon of [
    data("image/png", Buffer.from("<svg onload=alert(1)>")),
    data("image/svg+xml", Buffer.from("<svg/>")),
    "https://example.com/a.png",
  ])
    expect(await problem(make("İki", icon))).toEqual({ icon: ["picture"] });
});

it("keeps the API to administrators and organizations apart", async () => {
  const one = await setup();
  const two = await setup();
  const { id } = await one.contact(one.member.userId, { Email: "ayse@example.com" });
  const shop = await getSignals().createDefinition(one.ctx, {
    label: "Sipariş",
    service: "Mağaza",
  });
  const signal = { signal_namespace: shop.namespace, id, subject: "x" };
  // The administrator of another organization neither finds the signal nor the person.
  expect((await post(two.admin, two.ctx, [signal])).status).toBe(400);
  await getSignals().createDefinition(two.ctx, { label: "Sipariş", service: "Mağaza" });
  const answer = await post(two.admin, two.ctx, [
    { ...signal, id: undefined, email: "ayse@example.com" },
  ]);
  expect(answer.status).toBe(400);
  expect(await problem(getSignals().deleteDefinition(two.ctx, shop.id))).toBe("not_found");
  expect(
    await problem(getSignals().createDefinition(one.member, { label: "a", service: "b" })),
  ).toBe("permission_denied");
  await one.work();
  expect(await bell(one.member)).toEqual([]);
});

it("counts its own signals in scoring rules, each of them once", async () => {
  const { ctx, records, contact, work } = await setup();
  const shop = await getSignals().createDefinition(ctx, { label: "Sipariş", service: "Mağaza" });
  const { id } = await contact(ctx.userId);
  await scoringRules(ctx).save({
    name: "Mağaza",
    description: "",
    module: "Contacts",
    active: true,
    fieldRules: [],
    signalRules: [{ id: "a", signal: customKey(shop.id), points: 7 }],
  });
  const raise = () =>
    getSignals().raiseCustom(
      ctx.orgId,
      { signal_namespace: shop.namespace, subject: "x", message: "", actions: [], id },
      { module: "Contacts", id },
    );
  await raise();
  await raise();
  await work();
  const score = async () => (await records.get("Contacts", id)).fields.Touch_Point_Score;
  expect(await score()).toBe(14);
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE signals SET delivered_at = NULL WHERE organization_id = ${ctx.orgId}`),
  );
  await getSignals().deliver(ctx.orgId);
  expect(await score()).toBe(14);
  // The count is kept with the record but belongs to nobody's view of it.
  const [scanned] = await records.scan("Contacts", { ids: new Set([id]) });
  const views = [
    await records.get("Contacts", id),
    scanned,
    await records.update("Contacts", id, { Title: "Müdür" }),
  ];
  expect(views).toHaveLength(3);
  for (const view of views) expect(JSON.stringify(view)).not.toContain("$signals");
  expect(await score()).toBe(14);
});

it("lets the code of functions raise a signal", async () => {
  const { ctx, member, contact, work } = await setup();
  const { id } = await contact();
  await getSignals().createDefinition(ctx, { label: "Sipariş", service: "Mağaza" });
  const functions = getFunctions();
  const made = await functions.create(ctx, {
    name: "Test",
    apiName: "raise",
    description: "",
    category: "button",
  });
  const code = `return crm.raiseSignal({ signal_namespace: "magaza.siparis", id: "${id}", subject: "Yeni" }).id`;
  const saved = await functions.save(ctx, made.id, { code, arguments: [] }, made.revision);
  const { runId } = await functions.runForButton(ctx, { functionId: saved.id });
  expect(await functions.getRun(ctx, runId)).toMatchObject({ status: "done" });
  await work();
  expect(await bell(member)).toHaveLength(1);
});

it("removes old signals with their notifications", async () => {
  const { ctx, member, records, contact, work } = await setup();
  const { id } = await contact();
  await records.create("Calls", missed(id, member.userId));
  await work();
  const days = (count: number) => new Date(Date.now() + count * 86_400_000);
  expect(await getSignals().clean(ctx.orgId, days(SIGNAL_LIMITS.keptDays - 1))).toBe(0);
  expect(await getSignals().clean(ctx.orgId, days(SIGNAL_LIMITS.keptDays + 1))).toBe(1);
  expect((await listNotifications(member, () => signalReader(member), {})).items).toEqual([]);
});

it("stores many signals with one job and lists all of them page by page", async () => {
  const { ctx, member, contact, work } = await setup();
  const { id } = await contact();
  const count = 230;
  await getSignals().raise(
    ctx.orgId,
    Array.from({ length: count }, (_, at) => ({
      source: "call_missed" as const,
      key: `test:${at}`,
      record: { module: "Contacts", id },
    })),
  );
  const [jobs] = (
    await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT count(*)::int AS count FROM jobs
        WHERE organization_id = ${ctx.orgId} AND kind = 'signal_delivery'`),
    )
  ).rows as { count: number }[];
  expect(jobs?.count).toBe(1);
  await work();
  const seen = new Set<string>();
  for (let cursor: string | undefined; ; ) {
    const page = await listNotifications(member, () => signalReader(member), { cursor, limit: 50 });
    for (const item of page.items) seen.add(item.id);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  expect(seen.size).toBe(count);
});

it("lets the signal of a web form take the place of the form's own notice", async () => {
  const { ctx, work, turn } = await setup();
  const forms = createWebformService();
  const form = await forms.createForm(ctx, { name: "Contact", module: "Leads" });
  if (!form.draftVersion) throw new Error("A new form has a draft.");
  await forms.updateDraft(ctx, form.id, {
    fields: ["Last_Name", "Company"].map((name) => ({
      fieldApiName: name,
      label: name,
      required: true,
      hidden: false,
    })),
    settings: { ...form.draftVersion.settings, notifyOwner: true },
  });
  const published = await forms.publish(ctx, form.id);
  const { publicKey } = await forms.regeneratePublicKey(ctx, form.id);
  const submit = async (name: string) => {
    const { outcome } = await submitWebform({
      publicKey,
      data: {
        _token: createRenderToken({
          orgId: ctx.orgId,
          formId: form.id,
          versionId: published.publishedVersion?.id ?? "",
          issuedAt: Date.now() - 5000,
        }),
        Last_Name: name,
        Company: "Mep",
      },
      origin,
      isHostedRoute: true,
      appOrigin: origin,
      ip: "10.0.0.9",
      automation: webformAutomation,
    });
    expect(outcome).toBe("accepted");
    await work();
    const { items } = await listNotifications(ctx, () => signalReader(ctx), {});
    return items.map(({ kind, signal }) => [kind, signal?.record.name ?? null]);
  };
  expect(await submit("Bir")).toEqual([["webform_submission", null]]);
  await turn("webform_submitted", true);
  expect(await submit("İki")).toEqual([
    ["signal", "İki"],
    ["webform_submission", null],
  ]);
});

it("goes on for the others when an owner has left the organization", async () => {
  const { ctx, member, records, contact, work } = await setup();
  const gone = (await addAccessTestMember(ctx)).ctx;
  const { id } = await contact(gone.userId);
  await records.create("Calls", missed(id, member.userId));
  await removeMember(ctx, { userId: gone.userId });
  const mine = await contact();
  await records.create("Calls", missed(mine.id, member.userId));
  await work();
  expect((await bell(member)).map(({ record }) => record.id)).toContain(mine.id);
  expect(await getSignals().deliver(ctx.orgId)).toBe(0);
});

it("counts a signal in the end when counting failed, and tells nobody too little", async () => {
  const { ctx, member, records, contact } = await setup();
  const shop = await getSignals().createDefinition(ctx, { label: "Sipariş", service: "Mağaza" });
  const { id } = await contact();
  await scoringRules(ctx).save({
    name: "Mağaza",
    description: "",
    module: "Contacts",
    active: true,
    fieldRules: [],
    signalRules: [{ id: "a", signal: customKey(shop.id), points: 7 }],
  });
  await getSignals().raiseCustom(
    ctx.orgId,
    { signal_namespace: shop.namespace, subject: "x", message: "", actions: [], id },
    { module: "Contacts", id },
  );
  const readerFor = (orgId: string, userId: string) => signalReader({ orgId, userId });
  const deps = { jobQueue: new PostgresJobQueue(jobCatalog), readerFor };
  const ownersOf = async () => new Map([[`Contacts:${id}`, member.userId]]);
  const stopped = () => Promise.reject(new Error("stopped"));
  for (const broken of [
    new Signals({ ...deps, ownersOf, score: stopped }),
    new Signals({
      ...deps,
      ownersOf,
      readerFor: async () => ({ scan: stopped, isHidden: () => false }),
    }),
  ])
    await expect(broken.deliver(ctx.orgId)).rejects.toThrow("stopped");
  expect(await getSignals().deliver(ctx.orgId)).toBe(1);
  expect((await records.get("Contacts", id)).fields.Touch_Point_Score).toBe(7);
  expect(await bell(member)).toHaveLength(1);
});

it("takes hostile text as text", async () => {
  const { ctx, admin, member, contact, work } = await setup();
  const { id } = await contact();
  const shop = await getSignals().createDefinition(ctx, { label: "Sipariş", service: "Mağaza" });
  const answer = await post(admin, ctx, [
    {
      signal_namespace: shop.namespace,
      id,
      subject: "<img src=x>\0 \ud800!",
      message: "a\0b",
      request_id: "r\0",
      actions: [{ type: "link", open_in: "tab", display_name: "A\0ç", url: "https://a.test/" }],
    },
  ]);
  expect(answer.status).toBe(201);
  await work();
  expect(await bell(member)).toMatchObject([
    { subject: "<img src=x> !", message: "ab", actions: [{ display_name: "Aç" }] },
  ]);
});
