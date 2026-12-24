import {
  listMembers,
  type OrgContext,
  requireOrgContext,
  setOrganizationTimeZone,
  withOrg,
} from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import type { JobHandler } from "@crm/core/jobs";
import { mergeToken } from "@crm/core/mail/merge";
import type { MailSendRequest } from "@crm/core/mail/outbox";
import { createMassMailStore, MASS_MAIL_DAILY_LIMIT } from "@crm/core/mass-mail";
import {
  addAccessTestMember,
  addTestMember,
  createTestOrganization,
  runDueJobs,
} from "@crm/core/testing";
import { sql } from "@crm/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRecordService } from "@/lib/records";
import { jobCatalog, jobQueue } from "@/server/automation/queue";
import { optOut } from "@/server/mail/opt-out";
import { mailState } from "@/server/mail/state";
import { getTemplateStore } from "@/server/mail/templates";
import {
  changeMassMail,
  createMassMail,
  getMassMail,
  listMassMails,
  listRecipients,
  massMails,
  previewAudience,
  removeMassMail,
} from "./service";
import { massMailHandler } from "./worker";

/** What would have left the application. Nothing does. */
const { left } = vi.hoisted(() => ({ left: [] as MailSendRequest[] }));
vi.mock("@/server/mail/provider", () => ({
  mailProvider: {
    recipientGuard: () => {},
    sender: {
      send: async (request: MailSendRequest) => {
        left.push(request);
        return { status: "accepted", providerMessageId: `p-${request.idempotencyKey}` };
      },
    },
  },
}));
beforeEach(() => {
  left.length = 0;
});

const { createMailSendHandler } = await import("@crm/core/mail/outbox");
const { mailProvider } = await import("@/server/mail/provider");
const mailHandler = () =>
  createMailSendHandler({
    ...mailState,
    ...mailProvider,
    recordAddressLookup: { findByAddress: async () => [] },
    canReadRecord: () => false,
  });
const work = (ctx: OrgContext, handlers: JobHandler[] = [massMailHandler(), mailHandler()]) =>
  runDueJobs({ queue: jobQueue, catalog: jobCatalog, handlers, organizationId: ctx.orgId });

const connect = (ctx: OrgContext) =>
  mailState.repository.createMailbox({
    organizationId: ctx.orgId,
    id: `box-${ctx.userId}`,
    ownerUserId: ctx.userId,
    provider: "google",
    status: "connected",
    credentialRef: null,
    lastSyncAt: null,
    lastError: null,
  });
const NAME_FIELD: Partial<Record<string, string>> = {
  Cases: "Subject",
  Deals: "Deal_Name",
  Vendors: "Vendor_Name",
};
const template = async (ctx: OrgContext, module = "Leads", bodyHtml = "") =>
  (
    await getTemplateStore(ctx).create({
      module,
      name: `Haber ${module}`,
      subject: `Merhaba ${mergeToken(module, NAME_FIELD[module] ?? "Last_Name")}`,
      bodyHtml: bodyHtml || "<p>Haberler</p>",
      status: "active",
      folderId: null,
    })
  ).id;
const lead = async (ctx: OrgContext, name: string, email: string | null) =>
  (
    await getRecordService(ctx).create("Leads", {
      Last_Name: name,
      Company: "Example",
      ...(email ? { Email: email } : {}),
    })
  ).id;
const reasons = async (ctx: OrgContext, id: string) =>
  (await listRecipients(ctx, id, 0)).data.map(({ state, reason }) => reason ?? state);
const addresses = () => left.map(({ message }) => message.to[0]?.address).sort();

async function setup() {
  const { ctx } = await createTestOrganization();
  await connect(ctx);
  return { ctx, templateId: await template(ctx) };
}

describe("a mass e-mail to chosen records", () => {
  it("goes to everybody who may get it, once, and says why others did not", async () => {
    const { ctx, templateId } = await setup();
    const ids = [
      await lead(ctx, "Bir", "bir@example.test"),
      await lead(ctx, "Iki", "iki@example.test"),
      await lead(ctx, "Adressiz", null),
      await lead(ctx, "Cikan", "cikan@example.test"),
      "no-such-record",
    ];
    await optOut(ctx, "cikan@example.test", null);
    const preview = await previewAudience(ctx, "Leads", { ids });
    expect(preview).toMatchObject({
      total: 5,
      ready: 2,
      skipped: { no_address: 1, opted_out: 1, not_visible: 1 },
      left: MASS_MAIL_DAILY_LIMIT,
    });
    const { id } = await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    expect(left).toHaveLength(0);
    expect((await work(ctx)).failures).toEqual([]);
    expect(addresses()).toEqual(["bir@example.test", "iki@example.test"]);
    expect(left.map(({ message }) => message.subject).sort()).toEqual([
      "Merhaba Bir",
      "Merhaba Iki",
    ]);
    expect(await reasons(ctx, id)).toEqual([
      "sent",
      "sent",
      "no_address",
      "opted_out",
      "not_visible",
    ]);
    expect(await getMassMail(ctx, id)).toMatchObject({
      status: "sent",
      counts: { total: 5, sent: 2, skipped: 3, waiting: 0, queued: 0, notSent: 0 },
    });
    expect(await massMails.left(ctx)).toBe(MASS_MAIL_DAILY_LIMIT - 2);

    // A job that is delivered again, or made up by the recovery, sends nothing more.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mass_mails SET status = 'sending', scheduled_at = now() - interval '1 hour'
        WHERE id::text = ${id}`),
    );
    await massMails.recover(ctx.orgId);
    await work(ctx);
    expect(left).toHaveLength(2);
    expect((await getMassMail(ctx, id)).status).toBe("sent");
  });

  it("adds the ready unsubscribe link to a template that has none, and only then", async () => {
    const { ctx, templateId } = await setup();
    const own = await template(
      ctx,
      "Leads",
      `<p><a href="${mergeToken("Unsubscribe", "Default")}">Bye</a></p>`,
    );
    const ids = [await lead(ctx, "Bir", "bir@example.test")];
    await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    await createMassMail(ctx, "Leads", { audience: { ids }, templateId: own });
    await work(ctx);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT body_html FROM mail_bodies
        WHERE organization_id = ${ctx.orgId}`),
    );
    const links = rows.map((row) => String(row.body_html).split("${Unsubscribe.").length - 1);
    expect(links).toEqual([1, 1]);
  });

  it("goes on after a crash without writing to anybody twice", async () => {
    const { ctx, templateId } = await setup();
    const ids: string[] = [];
    for (let at = 0; at < 6; at++) ids.push(await lead(ctx, `L${at}`, `l${at}@example.test`));
    const { id } = await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    const handler = massMailHandler();
    let steps = 0;
    const crash: JobHandler = {
      ...handler,
      run: (context) =>
        handler.run({
          ...context,
          checkpoint: async () => {
            if (++steps === 4) throw new Error("killed");
          },
        }),
    };
    expect((await work(ctx, [crash, mailHandler()])).failures).toHaveLength(1);
    expect((await getMassMail(ctx, id)).counts).toMatchObject({ waiting: 3 });
    // The retry of the queue waits a while; the recovery stands in for it here.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mass_mails SET scheduled_at = now() - interval '1 hour'
        WHERE id::text = ${id}`),
    );
    await massMails.recover(ctx.orgId);
    await work(ctx);
    expect(addresses()).toEqual(ids.map((_, at) => `l${at}@example.test`));
  });

  it("keeps the daily limit when several are sent at the same time", async () => {
    const { ctx, templateId } = await setup();
    const ids: string[] = [];
    for (let at = 0; at < 4; at++) ids.push(await lead(ctx, `L${at}`, `l${at}@example.test`));
    const first = await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    const second = await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    await withOrg(ctx, (tx) =>
      tx.execute(sql`INSERT INTO mass_mail_days (organization_id, ends_at, used)
        VALUES (${ctx.orgId}, now() + interval '2 hours', ${MASS_MAIL_DAILY_LIMIT - 5})`),
    );
    const handler = massMailHandler();
    const jobs = await jobQueue.claim({
      workerId: "both",
      limit: 100,
      leaseMs: 60_000,
      maxRunningPerOrganization: 10,
    });
    await Promise.all(
      jobs
        .filter((job) => job.kind === "mass_mail" && job.organizationId === ctx.orgId)
        .map((job) =>
          handler.run({
            organizationId: ctx.orgId,
            job,
            fence: { organizationId: ctx.orgId, id: job.id, lockedBy: "", leaseToken: "" },
            signal: new AbortController().signal,
            checkpoint: async () => {},
          }),
        ),
    );
    const all = [...(await reasons(ctx, first.id)), ...(await reasons(ctx, second.id))];
    expect(all.filter((reason) => reason === "queued")).toHaveLength(5);
    expect(all.filter((reason) => reason === "limit")).toHaveLength(3);
    expect(await massMails.left(ctx)).toBe(0);
  });
});

describe("records with the same address", () => {
  it("get one message together, whatever the case and the spaces, also after a stop", async () => {
    const { ctx, templateId } = await setup();
    const ids = [
      await lead(ctx, "Bir", "ayni@example.test"),
      await lead(ctx, "Iki", "AYNI@Example.test"),
      await lead(ctx, "Uc", "baska@example.test"),
      await lead(ctx, "Dort", "ayni@example.test"),
    ];
    expect(await previewAudience(ctx, "Leads", { ids })).toMatchObject({
      total: 4,
      ready: 2,
      skipped: { same_address: 2 },
    });
    const { id } = await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    const handler = massMailHandler();
    let steps = 0;
    const crash: JobHandler = {
      ...handler,
      run: (context) =>
        handler.run({
          ...context,
          checkpoint: async () => {
            if (++steps === 2) throw new Error("killed");
          },
        }),
    };
    await work(ctx, [crash, mailHandler()]);
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mass_mails SET scheduled_at = now() - interval '1 hour'
        WHERE id::text = ${id}`),
    );
    await massMails.recover(ctx.orgId);
    await work(ctx);
    expect(addresses()).toEqual(["ayni@example.test", "baska@example.test"]);
    expect(await reasons(ctx, id)).toEqual(["sent", "same_address", "sent", "same_address"]);
    expect(await massMails.left(ctx)).toBe(MASS_MAIL_DAILY_LIMIT - 2);
    // Another mass e-mail goes to the address again.
    await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    await work(ctx);
    expect(left).toHaveLength(4);
  });
});

describe("the daily limit", () => {
  it("starts again once a day, however often the time zone of the organization changes", async () => {
    const { ctx, templateId } = await setup();
    let clock = "2030-05-10T20:30:00Z";
    const store = createMassMailStore({ jobQueue, now: () => new Date(clock) });
    const id = await store.create(ctx, {
      ...{ module: "Leads", templateId, templateName: "x", mailboxId: "box", scheduledAt: null },
      audience: { ids: ["1", "2", "3", "4", "5", "6"] },
    });
    await store.begin(await store.get(ctx, id), ctx.orgId, null);
    const mail = await store.get(ctx, id);
    const write = (position: number) =>
      store.settle(mail, ctx.orgId, position, {
        address: `${position}@example.test`,
        write: async () => `out-${position}`,
      });
    const at = async (time: string, zone: string) => {
      clock = time;
      await setOrganizationTimeZone(ctx, { timeZone: zone });
      return store.left(ctx);
    };
    const useUp = async (position: number) => {
      expect(await write(position)).toBe("done");
      await withOrg(ctx, (tx) =>
        tx.execute(sql`UPDATE mass_mail_days SET used = ${MASS_MAIL_DAILY_LIMIT}`),
      );
    };
    // Half past eleven at night in Istanbul; it is the next day in Tokyo, and midnight there is
    // eighteen hours away.
    expect(await at(clock, "Europe/Istanbul")).toBe(MASS_MAIL_DAILY_LIMIT);
    await useUp(1);
    expect(await at(clock, "Asia/Tokyo")).toBe(0);
    expect(await at(clock, "Pacific/Honolulu")).toBe(0);
    // The day it was used in is over.
    expect(await at("2030-05-10T21:00:00Z", "Pacific/Honolulu")).toBe(MASS_MAIL_DAILY_LIMIT);
    await useUp(2);
    // Midnight in Honolulu comes thirteen hours later, which is no full day.
    expect(await at("2030-05-11T10:01:00Z", "Pacific/Honolulu")).toBe(0);
    expect(await at("2030-05-12T10:01:00Z", "Pacific/Honolulu")).toBe(MASS_MAIL_DAILY_LIMIT);
    await useUp(3);
    // Without a change, every midnight counts.
    expect(await at("2030-05-13T09:59:00Z", "Pacific/Honolulu")).toBe(0);
    expect(await at("2030-05-13T10:00:00Z", "Pacific/Honolulu")).toBe(MASS_MAIL_DAILY_LIMIT);
  });
});

describe("a mass e-mail to modules beside leads", () => {
  it("goes to the contact of a deal, and to a vendor directly", async () => {
    const { ctx } = await setup();
    const records = getRecordService(ctx);
    const account = await records.create("Accounts", { Account_Name: "Kaya Boru" });
    const contact = await records.create("Contacts", {
      Last_Name: "Kaya",
      Email: "kaya@example.test",
    });
    const deal = async (name: string, contactId?: string) =>
      (
        await records.create("Deals", {
          Deal_Name: name,
          Stage: "Qualification",
          Closing_Date: "2030-01-31",
          Account_Name: { module: "Accounts", id: account.id, name: "" },
          ...(contactId ? { Contact_Name: { module: "Contacts", id: contactId, name: "" } } : {}),
        })
      ).id;
    const ids = [await deal("Boru", contact.id), await deal("Kimsesiz")];
    expect(await previewAudience(ctx, "Deals", { ids })).toMatchObject({
      total: 2,
      ready: 1,
      skipped: { no_address: 1 },
    });
    await createMassMail(ctx, "Deals", {
      audience: { ids },
      templateId: await template(ctx, "Deals"),
    });
    const vendor = await records.create("Vendors", {
      Vendor_Name: "Depo",
      Email: "depo@example.test",
    });
    await createMassMail(ctx, "Vendors", {
      audience: { ids: [vendor.id] },
      templateId: await template(ctx, "Vendors"),
    });
    expect((await work(ctx)).failures).toEqual([]);
    expect(addresses()).toEqual(["depo@example.test", "kaya@example.test"]);
    expect(left.map(({ message }) => message.subject).sort()).toEqual([
      "Merhaba Boru",
      "Merhaba Depo",
    ]);
  });
});

describe("a mass e-mail to a list", () => {
  it("reads the list when it starts, not when it is planned", async () => {
    const { ctx } = await setup();
    const templateId = await template(ctx, "Cases");
    const cases = getRecordService(ctx);
    const views = await cases.listViews("Cases");
    const viewId = views.find((view) => view.isDefault)?.id ?? "";
    const add = (subject: string, email: string) =>
      cases.create("Cases", {
        Subject: subject,
        Status: "New",
        Case_Origin: "Email",
        Email: email,
      });
    await add("Eski", "eski@example.test");
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const { id } = await createMassMail(ctx, "Cases", {
      audience: { viewId },
      templateId,
      scheduledAt: at,
    });
    await work(ctx);
    expect(left).toHaveLength(0);
    await add("Yeni", "yeni@example.test");
    await changeMassMail(ctx, id, { action: "stop" });
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mass_mails SET scheduled_at = now() WHERE id::text = ${id}`),
    );
    await changeMassMail(ctx, id, { action: "start" });
    await work(ctx);
    expect(addresses()).toEqual(["eski@example.test", "yeni@example.test"]);
  });

  it("allows ten scheduled ones per module", async () => {
    const { ctx, templateId } = await setup();
    const ids = [await lead(ctx, "Bir", "bir@example.test")];
    const plan = () =>
      createMassMail(ctx, "Leads", {
        audience: { ids },
        templateId,
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    const planned = await Promise.allSettled(Array.from({ length: 12 }, plan));
    expect(planned.filter(({ status }) => status === "fulfilled")).toHaveLength(10);
    // One that leaves at once takes no place among them.
    await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
  });
});

describe("who may send and change a mass e-mail", () => {
  it("needs the permission of the profile, also when it starts", async () => {
    const { ctx, templateId } = await setup();
    const standard = (await listProfiles(ctx)).find((profile) => profile.kind === "standard");
    const { id: profile, permissions } = await cloneProfile(ctx, {
      sourceProfileId: standard?.id ?? "",
      name: "No mass",
    });
    const allow = (mass: string[]) =>
      updateProfile(ctx, {
        profileId: profile,
        permissions: { ...permissions, email: { ...permissions.email, mass } },
      });
    const member = await addAccessTestMember(ctx, { profile });
    /** Each request reads the profile again. */
    const now = () => requireOrgContext(member.headers, ctx.orgSlug);
    await connect(member.ctx);
    await getTemplateStore(ctx).setSharing(templateId, { visibility: "public", shares: [] });
    const ids = [await lead(member.ctx, "Bir", "bir@example.test")];
    await allow([]);
    await expect(
      createMassMail(await now(), "Leads", { audience: { ids }, templateId }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    await allow(["Leads"]);
    const { id } = await createMassMail(await now(), "Leads", { audience: { ids }, templateId });
    await allow([]);
    await work(ctx);
    expect(left).toHaveLength(0);
    expect(await getMassMail(ctx, id)).toMatchObject({
      status: "stopped",
      stopReason: "not_allowed",
      isMine: false,
      canDelete: true,
    });
    await expect(listMassMails(await now(), "Leads")).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(getMassMail(await now(), id)).rejects.toMatchObject({ code: "not_found" });
    // An administrator may delete it, but not send it in the name of somebody else.
    await expect(changeMassMail(ctx, id, { action: "start" })).rejects.toMatchObject({
      code: "permission_denied",
    });
    await removeMassMail(ctx, id);
    expect((await listMassMails(ctx, "Leads")).data).toEqual([]);
  });

  it("asks again while it is under way, and stops when the sender may no longer", async () => {
    const { ctx, templateId } = await setup();
    const standard = (await listProfiles(ctx)).find((profile) => profile.kind === "standard");
    const { id: profile, permissions } = await cloneProfile(ctx, {
      sourceProfileId: standard?.id ?? "",
      name: "Mass for now",
    });
    const allow = (mass: string[]) =>
      updateProfile(ctx, {
        profileId: profile,
        permissions: { ...permissions, email: { ...permissions.email, mass } },
      });
    await allow(["Leads"]);
    const member = await addAccessTestMember(ctx, { profile });
    await connect(member.ctx);
    await getTemplateStore(ctx).setSharing(templateId, { visibility: "public", shares: [] });
    const ids: string[] = [];
    for (let at = 0; at < 30; at++)
      ids.push(await lead(member.ctx, `L${at}`, `l${at}@example.test`));
    const { id } = await createMassMail(member.ctx, "Leads", { audience: { ids }, templateId });
    const handler = massMailHandler();
    let steps = 0;
    const loses: JobHandler = {
      ...handler,
      run: (context) =>
        handler.run({
          ...context,
          checkpoint: async () => {
            if (++steps === 1) await allow([]);
          },
        }),
    };
    await work(ctx, [loses, mailHandler()]);
    expect(await getMassMail(ctx, id)).toMatchObject({
      status: "stopped",
      stopReason: "not_allowed",
      counts: { sent: 25, waiting: 5 },
    });
  });

  it("leaves out a member of the organization who unsubscribed", async () => {
    const { ctx } = await setup();
    const { ctx: colleague } = await addTestMember(ctx, "member");
    const email =
      (await listMembers(ctx)).find(({ userId }) => userId === colleague.userId)?.email ?? "";
    const ids = [await lead(ctx, "Uye", email)];
    await optOut(ctx, email, null);
    expect(await previewAudience(ctx, "Leads", { ids })).toMatchObject({
      ready: 0,
      skipped: { opted_out: 1 },
    });
  });

  it("says no more about a hidden record than about one that does not exist", async () => {
    const { ctx } = await setup();
    const ids = [await lead(ctx, "Gizli", "gizli@example.test")];
    const member = await addAccessTestMember(ctx);
    const seen = await previewAudience(member.ctx, "Leads", { ids });
    expect(seen).toMatchObject({ ready: 0, skipped: { not_visible: 1 } });
    expect(await previewAudience(member.ctx, "Leads", { ids: ["no-such-record"] })).toEqual(seen);
  });

  it("needs a mail account, and shows nothing to another organization", async () => {
    const { ctx, templateId } = await setup();
    const ids = [await lead(ctx, "Bir", "bir@example.test")];
    const { id } = await createMassMail(ctx, "Leads", { audience: { ids }, templateId });
    const colleague = await addTestMember(ctx, "admin");
    expect((await previewAudience(colleague.ctx, "Leads", { ids })).sender).toBeNull();
    await expect(
      createMassMail(colleague.ctx, "Leads", { audience: { ids }, templateId }),
    ).rejects.toMatchObject({ code: "mail_not_connected" });
    const other = await createTestOrganization();
    await expect(getMassMail(other.ctx, id)).rejects.toMatchObject({ code: "not_found" });
    await expect(previewAudience(ctx, "Accounts", { ids })).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
