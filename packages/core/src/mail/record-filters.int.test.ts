import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import type { RelatedModuleFilter, SystemFiltersValue } from "../records";
import { createFixtureRecordService } from "../records/fixture";
import { systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import { createPostgresMailRepository } from "./postgres-repository";
import { mailRecordFilters } from "./record-filters";
import type { MailMessage } from "./types";

const day = (n: number) => `2026-02-${String(n).padStart(2, "0")}T10:00:00.000Z`;
const february = { from: "2026-02-01T00:00:00Z", to: "2026-03-01T00:00:00Z" };

async function setup() {
  const { ctx } = await createTestOrganization();
  const { ctx: peer } = await addTestMember(ctx, "member");
  const mail = createPostgresMailRepository();
  const serviceOf = (viewer: OrgContext) =>
    createFixtureRecordService(viewer, {
      outside: { ...mailRecordFilters(viewer), cadences: async () => new Set() },
    });
  const service = serviceOf(ctx);
  for (const [id, ownerUserId] of [
    ["box", ctx.userId],
    ["peer-box", peer.userId],
  ] as const)
    await mail.createMailbox({
      organizationId: ctx.orgId,
      id,
      ownerUserId,
      provider: "google",
      status: "connected",
      credentialRef: `credential-${id}`,
      lastSyncAt: null,
      lastError: null,
    });
  const lead = async (Last_Name: string) =>
    (await service.create("Leads", { Last_Name, Company: "Mail filter" })).id;
  const send = async (recordId: string, id: string, more: Partial<MailMessage> = {}) => {
    await mail.upsertMessage({
      organizationId: ctx.orgId,
      id,
      mailboxId: "box",
      threadId: null,
      providerMessageKey: `key-${id}`,
      messageIdHeader: `<${id}@example.test>`,
      inReplyTo: null,
      references: [],
      subject: `Subject ${id}`,
      from: [{ address: "owner@example.test" }],
      to: [{ address: "ayse@example.test" }, { address: "ali@example.test" }],
      cc: [],
      bcc: [{ address: "hidden@example.test" }],
      sentAt: day(1),
      receivedAt: null,
      folder: "sent",
      summary: "",
      bodyRef: null,
      ...more,
    });
    await mail.putLink({
      organizationId: ctx.orgId,
      messageId: id,
      module: "leads",
      recordId,
      source: "auto",
      ambiguous: false,
    });
  };
  const viewId = (await service.listViews("Leads")).find((view) => view.isDefault)?.id ?? "";
  const filters = { field: "Company", comparator: "equal" as const, value: "Mail filter" };
  const names = async (
    more: { systemFilters?: SystemFiltersValue; relatedModules?: RelatedModuleFilter[] },
    viewer = ctx,
  ) => {
    const own = serviceOf(viewer);
    const { records } = await own.list("Leads", {
      viewId,
      page: 1,
      perPage: 100,
      filters,
      sort: { field: "Last_Name", order: "asc" },
      ...more,
    });
    expect(await own.count("Leads", { viewId, filters, ...more })).toBe(records.length);
    return records.map((record) => record.fields.Last_Name);
  };
  return { ctx, peer, mail, lead, send, names };
}

it("filters by the latest e-mail of a record", async () => {
  const { lead, send, names } = await setup();
  const inbox = { folder: "inbox" as const, sentAt: null };
  await send(await lead("Sent"), "a-sent");
  const answered = await lead("Answered");
  await send(answered, "b-sent");
  await send(answered, "b-in", {
    ...inbox,
    receivedAt: day(2),
    inReplyTo: "<b-sent@example.test>",
  });
  const unrelated = await lead("Received");
  await send(unrelated, "c-sent");
  await send(unrelated, "c-in", { ...inbox, receivedAt: day(3) });
  await lead("Nothing");
  const latest = (status: "sent" | "received" | "replied", period = february) =>
    names({ systemFilters: { latestEmail: { status, period } } });
  expect(await latest("sent")).toEqual(["Sent"]);
  expect(await latest("replied")).toEqual(["Answered"]);
  expect(await latest("received")).toEqual(["Received"]);
  // The latest message decides, not any message of the period.
  expect(await latest("received", { from: day(1), to: day(2) })).toEqual([]);
});

it("finds records with and without an e-mail sent from here", async () => {
  const { ctx, lead, send, names } = await setup();
  const offer = await lead("Offer");
  await send(offer, "a-sent", { subject: "İNDİRİM teklifi", sentAt: day(5) });
  // Written in another mail program, and an answer: neither was sent from here.
  await send(await lead("Elsewhere"), "gmail-1");
  await send(await lead("Inbox"), "gmail-2", { folder: "inbox", receivedAt: day(1) });
  await send(await lead("Draft"), "waiting-sent", { folder: "draft", sentAt: null });
  const emails = (presence: "with" | "without", ...criteria: RelatedModuleFilter["criteria"]) =>
    names({ relatedModules: [{ module: "Emails", presence, criteria }] });
  expect(await emails("with")).toEqual(["Offer"]);
  expect(await emails("without")).toEqual(["Draft", "Elsewhere", "Inbox"]);
  const is = (field: string, comparator: "contains" | "equal" | "greater_than", value: string) =>
    ({ field, comparator, value }) as const;
  expect(await emails("with", is("Subject", "contains", "indirim"))).toEqual(["Offer"]);
  expect(await emails("with", is("Subject", "contains", "fatura"))).toEqual([]);
  expect(await emails("with", is("Sent_To", "contains", "ali@"))).toEqual(["Offer"]);
  // A hidden copy is told by the message itself, not by a filter.
  expect(await emails("with", is("Sent_To", "contains", "hidden@"))).toEqual([]);
  expect(await emails("with", is("Sent_By", "equal", ctx.userId))).toEqual(["Offer"]);
  expect(await emails("with", is("Sent_Time", "greater_than", "2026-02-04"))).toEqual(["Offer"]);
  expect(await emails("with", is("Sent_Time", "greater_than", "2026-02-06"))).toEqual([]);
  await expect(emails("with", is("Body", "contains", "x"))).rejects.toMatchObject({
    code: "validation",
  });
});

it("tells nobody about mail that they cannot open", async () => {
  const { ctx, peer, mail, lead, send, names } = await setup();
  await send(await lead("Private"), "a-sent");
  await send(await lead("Shared"), "b-sent");
  await mail.setShared(ctx.orgId, "b-sent", true);
  const sent = { systemFilters: { latestEmail: { status: "sent" as const, period: february } } };
  const having = (presence: "with" | "without"): { relatedModules: RelatedModuleFilter[] } => ({
    relatedModules: [{ module: "Emails", presence, criteria: [] }],
  });
  expect(await names(sent)).toEqual(["Private", "Shared"]);
  expect(await names(sent, { ...ctx, userId: peer.userId })).toEqual(["Shared"]);
  // An administrator reads no private mail either, and it looks like no mail at all.
  expect(await names(having("with"), { ...ctx, userId: peer.userId })).toEqual(["Shared"]);
  expect(await names(having("without"), { ...ctx, userId: peer.userId })).toEqual(["Private"]);
  const other = await createTestOrganization();
  expect(await mailRecordFilters({ ...other.ctx, userId: ctx.userId }).emailed("Leads")).toEqual(
    new Set(),
  );
});

it("tells answers from first messages among very many, also before the database knows them", async () => {
  const { ctx } = await setup();
  await withOrg(systemOrgContext(ctx.orgId), async (tx) => {
    // Every second message is an answer; half of those answer the one before.
    await tx.execute(sql`
      INSERT INTO mail_messages (organization_id, id, mailbox_id, provider_message_key,
        message_id_header, in_reply_to, reference_ids, subject, from_list, to_list, cc_list,
        bcc_list, from_addresses, summary, folder, sent_at, received_at)
      SELECT ${ctx.orgId}, 'm' || n, 'box', 'k' || n, '<' || n || '>',
        CASE WHEN n % 4 = 0 THEN '<' || n - 1 || '>' END, '[]', '', '[]', '[]', '[]', '[]', '{}', '',
        CASE WHEN n % 2 = 0 THEN 'inbox' ELSE 'sent' END, ${day(1)}::timestamptz + n * interval '1 s',
        CASE WHEN n % 2 = 0 THEN ${day(1)}::timestamptz + n * interval '1 s' END
      FROM generate_series(1, 40000) n`);
    // The checks of the links would go on with the plan they had while the table was empty.
    await tx.execute(sql`DISCARD PLANS`);
    await tx.execute(sql`
      INSERT INTO mail_links (organization_id, message_id, module, record_id, source, ambiguous)
      SELECT ${ctx.orgId}, 'm' || n, 'leads', 'r' || n, 'auto', false
      FROM generate_series(1, 40000) n`);
  });
  const { latestEmail } = mailRecordFilters(ctx);
  const count = async (status: "sent" | "received" | "replied") =>
    (await latestEmail("Leads", { status, period: february })).size;
  const start = performance.now();
  expect(await count("sent")).toBe(20_000);
  expect(await count("received")).toBe(10_000);
  expect(await count("replied")).toBe(10_000);
  expect(performance.now() - start).toBeLessThan(10_000);
});
