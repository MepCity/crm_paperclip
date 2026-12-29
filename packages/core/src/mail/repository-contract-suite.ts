import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { MailMessage, MailRecordRef, MailRepository, OutboxItem } from "./types";

export interface MailContractOrg {
  repository: MailRepository;
  orgId: string;
  /** Two members. */
  owner: string;
  peer: string;
}

const day = (n: number, hour = 10) =>
  new Date(Date.UTC(2026, 10, n, hour)).toISOString().replace(".000Z", "Z");
const time = (n: number, hour = 10) => new Date(day(n, hour)).toISOString();

/** What every place that keeps mailboxes has to do. */
export function describeMailRepositoryContract(name: string, open: () => Promise<MailContractOrg>) {
  async function setup() {
    const org = await open();
    const { repository, orgId } = org;
    const box = (id: string, ownerUserId: string) =>
      repository.createMailbox({
        organizationId: orgId,
        id,
        ownerUserId,
        provider: "google",
        status: "connected",
        credentialRef: `credential-${id}`,
        lastSyncAt: null,
        lastError: null,
      });
    await box("box", org.owner);
    await box("peer-box", org.peer);
    const add = (id: string, more: Partial<MailMessage> = {}) =>
      repository.upsertMessage({
        organizationId: orgId,
        id,
        mailboxId: "box",
        threadId: null,
        providerMessageKey: `key-${id}`,
        messageIdHeader: `<${id}@example.test>`,
        inReplyTo: null,
        references: ["<first@example.test>"],
        subject: `Subject ${id}`,
        from: [{ address: "Sender@Example.test", name: "Sender" }],
        to: [{ address: "reader@example.test" }],
        cc: [],
        bcc: [{ address: "hidden@example.test" }],
        sentAt: day(1),
        receivedAt: day(1),
        folder: "inbox",
        summary: "Summary",
        bodyRef: `body-${id}`,
        ...more,
      });
    const link = (messageId: string, ref: MailRecordRef, source: "auto" | "manual" = "manual") =>
      repository.putLink({ organizationId: orgId, messageId, ...ref, source, ambiguous: false });
    const queue = async (id: string, more: Partial<OutboxItem> = {}) => {
      await add(`${id}-draft`, { folder: "draft", sentAt: null, receivedAt: null });
      return repository.putOutboxItem({
        organizationId: orgId,
        id,
        mailboxId: "box",
        messageId: `${id}-draft`,
        status: "queued",
        attempts: 0,
        nextAttemptAt: null,
        lastError: null,
        scheduledAt: null,
        ...more,
      });
    };
    const folder = (viewerId = org.owner, readable: MailRecordRef[] = []) => ({
      viewerId,
      scope: { folder: "inbox" as const },
      readable,
      limit: 50,
    });
    return { ...org, box, add, link, queue, folder };
  }
  const lead = { module: "leads" as const, recordId: "lead-1" };
  const ids = (rows: { messages: readonly MailMessage[] }[]) =>
    rows.map(({ messages }) => messages.map(({ id }) => id));

  describe(`mail repository: ${name}`, () => {
    it("keeps one mailbox for each member and what the synchronization knows of it", async () => {
      const { repository, orgId, owner, peer, box } = await setup();
      expect(await repository.mailboxesOf(orgId, owner)).toEqual([
        {
          organizationId: orgId,
          id: "box",
          ownerUserId: owner,
          provider: "google",
          status: "connected",
          credentialRef: "credential-box",
          address: null,
          lastSyncAt: null,
          lastError: null,
          syncWindowDays: 30,
          folders: ["inbox", "sent"],
        },
      ]);
      await expect(box("second", owner)).rejects.toBeInstanceOf(ConflictError);
      await expect(box("box", owner)).rejects.toBeInstanceOf(ConflictError);
      await repository.setMailboxStatus(orgId, "peer-box", "error", "auth_revoked");
      expect(await repository.findMailbox(orgId, "peer-box")).toMatchObject({
        ownerUserId: peer,
        status: "error",
        lastError: "auth_revoked",
      });
      expect(await repository.findMailbox(orgId, "missing")).toBeUndefined();
      const owners = await repository.owners(orgId, ["peer-box", "missing"]);
      expect([...owners]).toMatchObject([["peer-box", { userId: peer, former: false }]]);
      const state = {
        organizationId: orgId,
        mailboxId: "box",
        folder: "inbox" as const,
        cursor: null,
        lastSyncedAt: null,
        lastError: null,
      };
      expect(await repository.getSyncState(orgId, "box", "inbox")).toEqual(state);
      const later = { ...state, cursor: "page-2", lastSyncedAt: time(2) };
      await repository.putSyncState(later);
      expect(await repository.getSyncState(orgId, "box", "inbox")).toEqual(later);
      expect(await repository.getSyncState(orgId, "box", "sent")).toMatchObject({ cursor: null });
      for (const refused of [
        () => repository.getSyncState(orgId, "missing", "inbox"),
        () => repository.putSyncState({ ...state, mailboxId: "missing" }),
        () => repository.setMailboxStatus(orgId, "missing", "error", null),
      ])
        await expect(refused()).rejects.toBeInstanceOf(NotFoundError);
    });

    it("keeps the mailbox, stored messages and cancellation reason across reconnection", async () => {
      const { repository, orgId, add, queue } = await setup();
      const received = await add("received");
      const pending = await queue("pending");
      await expect(
        repository.connectMailbox(orgId, "box", "not an email", "new-credential"),
      ).rejects.toBeInstanceOf(ValidationError);
      await repository.connectMailbox(orgId, "box", "  mailbox@example.test  ", "new-credential");
      expect(await repository.findMailbox(orgId, "box")).toMatchObject({
        address: "mailbox@example.test",
        credentialRef: "new-credential",
      });
      await repository.disconnectMailbox(orgId, "box");
      expect(await repository.findMailbox(orgId, "box")).toMatchObject({
        status: "disconnected",
        credentialRef: null,
      });
      await repository.connectMailbox(orgId, "box", "other@example.test", "next-credential");
      expect(await repository.findMailbox(orgId, "box")).toMatchObject({
        id: "box",
        address: "other@example.test",
        status: "connected",
      });
      expect(await repository.findMessage(orgId, received.id)).toEqual(received);
      expect(await repository.findOutboxItem(orgId, pending.id)).toMatchObject({
        status: "cancelled",
        lastError: "mailbox_disconnected",
      });
    });

    it("stores a message once for its provider's key and never moves or publishes it", async () => {
      const { repository, orgId, add, folder } = await setup();
      const first = await add("one", { sharedByOwner: true });
      expect(first).toMatchObject({
        id: "one",
        sharedByOwner: false,
        from: [{ address: "Sender@Example.test", name: "Sender" }],
        references: ["<first@example.test>"],
      });
      await repository.setShared(orgId, "one", true);
      const again = await add("other", { providerMessageKey: "key-one", subject: "Changed" });
      expect(again).toEqual({ ...first, sharedByOwner: true });
      expect(await repository.findMessage(orgId, "one")).toEqual(again);
      expect(await repository.findMessage(orgId, "other")).toBeUndefined();
      await expect(add("one", { providerMessageKey: "different" })).rejects.toBeInstanceOf(
        ConflictError,
      );
      await expect(add("two", { mailboxId: "missing" })).rejects.toBeInstanceOf(NotFoundError);
      await expect(add("two", { threadId: "missing" })).rejects.toBeInstanceOf(NotFoundError);
      await repository.putThread({
        organizationId: orgId,
        id: "peer-thread",
        mailboxId: "peer-box",
        source: "headers",
        providerThreadKey: null,
      });
      await expect(add("two", { threadId: "peer-thread" })).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        repository.putThread({
          organizationId: orgId,
          id: "peer-thread",
          mailboxId: "box",
          source: "headers",
          providerThreadKey: null,
        }),
      ).rejects.toBeInstanceOf(ConflictError);
      await expect(repository.setShared(orgId, "missing", true)).rejects.toBeInstanceOf(
        NotFoundError,
      );
      expect(ids((await repository.conversations(orgId, folder())).conversations)).toEqual([
        ["one"],
      ]);
    });

    it("groups threads, newest first, and gives them page by page", async () => {
      const { repository, orgId, add, folder } = await setup();
      await repository.putThread({
        organizationId: orgId,
        id: "thread",
        mailboxId: "box",
        source: "provider",
        providerThreadKey: "t",
      });
      await add("t2", { threadId: "thread", sentAt: day(5) });
      await add("t1", { threadId: "thread", sentAt: day(2) });
      // The same moment, and a message that only knows when it came in.
      for (const id of ["c", "a", "b"]) await add(id, { sentAt: day(3) });
      await add("late", { sentAt: null, receivedAt: day(6) });
      await add("undated", { sentAt: null, receivedAt: null });
      await add("sent", { folder: "sent", sentAt: day(9) });
      await add("theirs", { mailboxId: "peer-box", sentAt: day(9) });
      const all = [["late"], ["t1", "t2"], ["a"], ["b"], ["c"], ["undated"]];
      const whole = await repository.conversations(orgId, folder());
      expect(ids(whole.conversations)).toEqual(all);
      expect(whole).toMatchObject({ next: null, total: 6 });

      const pages: string[][][] = [];
      let after: string | undefined;
      do {
        const page = await repository.conversations(orgId, {
          ...folder(),
          limit: 2,
          ...(after ? { after } : {}),
        });
        expect(page.total).toBe(after ? null : 6);
        expect(page.next).toBe(page.next && page.conversations.at(-1)?.place);
        pages.push(ids(page.conversations));
        after = page.next ?? undefined;
      } while (after);
      expect(pages).toEqual([all.slice(0, 2), all.slice(2, 4), all.slice(4)]);
      for (const token of ["nonsense", Buffer.from('["x","y","z"]').toString("base64url")])
        await expect(
          repository.conversations(orgId, { ...folder(), after: token }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("keeps the reply sender across folders for the conversation owner only", async () => {
      const { repository, orgId, peer, add, link, folder } = await setup();
      const threadId = "organization-reply";
      const organizationAddressId = randomUUID();
      await repository.putThread({
        organizationId: orgId,
        id: threadId,
        mailboxId: "box",
        source: "headers",
        providerThreadKey: null,
      });
      await add("sent", { threadId, folder: "sent", organizationAddressId, sentAt: day(1) });
      await add("received", { threadId, receivedAt: day(2) });
      await link("received", lead);
      await repository.setShared(orgId, "received", true);
      const mine = (await repository.conversations(orgId, folder())).conversations;
      expect(mine).toMatchObject([{ replyOrganizationAddressId: organizationAddressId }]);
      expect(mine[0]?.messages.map(({ id }) => id)).toContain("received");
      const [shared] = (await repository.conversations(orgId, folder(peer, [lead]))).conversations;
      expect(shared?.messages[0]?.id).toBe("received");
      expect(shared?.replyOrganizationAddressId).toBeUndefined();
      await add("sent-personal", { threadId, folder: "sent", sentAt: day(3), receivedAt: null });
      const [conversation] = (await repository.conversations(orgId, folder())).conversations;
      expect(conversation?.replyOrganizationAddressId).toBeUndefined();
    });

    it("lists what others shared for the records that were checked, and nothing else", async () => {
      const { repository, orgId, owner, peer, add, link, folder } = await setup();
      const other = { module: "deals" as const, recordId: "deal-1" };
      for (const id of ["private", "shared", "elsewhere", "unlinked"]) await add(id);
      await link("private", lead);
      await link("shared", lead);
      await link("elsewhere", other);
      for (const id of ["shared", "elsewhere", "unlinked"])
        await repository.setShared(orgId, id, true);
      expect(await repository.sharedRecords(orgId, owner, "inbox")).toEqual([]);
      expect(await repository.sharedRecords(orgId, peer, "sent")).toEqual([]);
      const refs = await repository.sharedRecords(orgId, peer, "inbox");
      expect(refs).toHaveLength(2);
      expect(refs).toEqual(expect.arrayContaining([lead, other]));
      const seen = async (readable: MailRecordRef[]) =>
        ids((await repository.conversations(orgId, folder(peer, readable))).conversations);
      expect(await seen([])).toEqual([]);
      expect(await seen([lead])).toEqual([["shared"]]);
      const record = async (viewerId: string, scope: MailRecordRef) =>
        ids(
          (
            await repository.conversations(orgId, {
              viewerId,
              scope,
              readable: [],
              limit: 50,
            })
          ).conversations,
        );
      expect(await record(peer, lead)).toEqual([["shared"]]);
      expect(await record(owner, lead)).toEqual([["private"], ["shared"]]);
      expect(await record(owner, { module: "contacts", recordId: "lead-1" })).toEqual([]);
    });

    it("keeps text, read state and files of a message", async () => {
      const { repository, orgId, add } = await setup();
      await add("one");
      await add("two", { bodyRef: null });
      await repository.putBody(orgId, "box", "body-one", { body: "Text", bodyHtml: "<b>Text</b>" });
      // The reference names the content: the first one stays.
      await repository.putBody(orgId, "box", "body-one", { body: "Other" });
      await repository.setMarks(orgId, ["two"], { unread: true });
      await repository.setMarks(orgId, ["one", "two"], { starred: true });
      expect(await repository.contents(orgId, ["one", "two", "missing"])).toEqual(
        new Map([
          ["one", { body: "Text", bodyHtml: "<b>Text</b>", unread: false, starred: true }],
          ["two", { body: "", unread: true, starred: true }],
        ]),
      );
      // One of them is missing, so nothing is changed.
      await expect(
        repository.setMarks(orgId, ["two", "missing"], { unread: false }),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect((await repository.contents(orgId, ["two"])).get("two")?.unread).toBe(true);
      await repository.setMarks(orgId, ["two"], { unread: false });
      expect((await repository.contents(orgId, ["two"])).get("two")).toMatchObject({
        unread: false,
        starred: true,
      });
      await expect(
        repository.putBody(orgId, "missing", "x", { body: "Text" }),
      ).rejects.toBeInstanceOf(NotFoundError);
      const file = (id: string, messageId = "one") => ({
        organizationId: orgId,
        id,
        messageId,
        name: `${id}.txt`,
        size: 3,
        contentType: "text/plain",
        storage: "not_stored" as const,
        blobRef: null,
      });
      for (const id of ["z", "a"]) await repository.putAttachment(file(id));
      await repository.putAttachment({ ...file("z"), size: 4 });
      // In the order the message has them.
      expect(await repository.attachments(orgId, ["one", "two"])).toEqual([
        { ...file("z"), size: 4 },
        file("a"),
      ]);
      await expect(repository.putAttachment(file("a", "two"))).rejects.toBeInstanceOf(
        ConflictError,
      );
      await expect(repository.putAttachment(file("b", "missing"))).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });

    it("keeps manual links, and moves all links of a record to another once", async () => {
      const { repository, orgId, add, link } = await setup();
      await add("one");
      await add("two");
      const contact = { module: "contacts" as const, recordId: "contact-1" };
      await link("one", lead);
      expect((await link("one", lead, "auto")).source).toBe("manual");
      await link("two", lead, "auto");
      await link("two", contact);
      await link("one", { module: "leads", recordId: "other" });
      await repository.moveLinks(orgId, lead, contact);
      await repository.moveLinks(orgId, lead, contact);
      const links = (await repository.links(orgId, ["one", "two"])).map((row) =>
        [row.messageId, row.module, row.recordId, row.source].join(" "),
      );
      expect(links.sort()).toEqual([
        "one contacts contact-1 manual",
        "one leads other manual",
        "two contacts contact-1 manual",
      ]);
      await repository.removeLink(orgId, "two", "contacts", "contact-1");
      expect(await repository.links(orgId, ["two"])).toEqual([]);
      await expect(link("missing", lead)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("finds the answer of a person by link or address, since a moment", async () => {
      const { repository, orgId, add, link } = await setup();
      await add("one", { receivedAt: day(5) });
      await add("mine", { folder: "sent", from: [{ address: "me@example.test" }] });
      const ask = (address: string | null, since: string, recordId = "lead-1") =>
        repository.hasReply(orgId, { module: "leads", recordId, address, since: new Date(since) });
      expect(await ask(" SENDER@example.test", day(4))).toBe(true);
      expect(await ask("sender@example.test", day(6))).toBe(false);
      expect(await ask("me@example.test", day(1))).toBe(false);
      expect(await ask(null, day(4))).toBe(false);
      await link("one", lead);
      expect(await ask(null, day(4))).toBe(true);
      expect(await ask(null, day(4), "lead-2")).toBe(false);
    });

    it("lets one of many take a waiting message, and only from the state it expects", async () => {
      const { repository, orgId, queue } = await setup();
      const queued = await queue("send", { scheduledAt: day(2) });
      expect(await repository.findOutboxItem(orgId, "send")).toEqual(queued);
      // Given another time, it is not to be taken for the old one.
      const plan = (scheduledAt: string, planned: string | null) =>
        repository.moveOutboxItem(
          orgId,
          "send",
          ["queued"],
          { status: "queued", scheduledAt },
          planned,
        );
      expect(await plan(day(3), null)).toBeUndefined();
      const item = { ...queued, scheduledAt: time(3) };
      expect(await plan(time(3), day(2))).toEqual(item);
      expect(await plan(day(4), day(2))).toBeUndefined();
      const claim = () =>
        repository.moveOutboxItem(orgId, "send", ["queued"], { status: "sending", attempts: 1 });
      const claims = await Promise.all([claim(), claim(), claim()]);
      expect(claims.filter(Boolean)).toEqual([{ ...item, status: "sending", attempts: 1 }]);
      const move = (
        from: "sending" | "unknown",
        status: "failed" | "sent",
        lastError: string | null,
      ) => repository.moveOutboxItem(orgId, "send", [from], { status, lastError });
      expect(await move("unknown", "sent", null)).toBeUndefined();
      await move("sending", "failed", "delivery_unknown");
      expect(await move("unknown", "failed", "rejected")).toMatchObject({ lastError: "rejected" });
      // Failed for certain is not unknown any more.
      expect(await move("unknown", "sent", null)).toBeUndefined();
      expect(
        await repository.moveOutboxItem(orgId, "missing", ["queued"], { status: "sent" }),
      ).toBeUndefined();
      await expect(
        repository.putOutboxItem({ ...item, id: "x", messageId: "missing" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("lists what waits or failed, soonest first, and hides what has left", async () => {
      const { repository, orgId, owner, peer, queue, link } = await setup();
      await queue("later", { scheduledAt: day(9) });
      await queue("sooner", { scheduledAt: day(8) });
      await queue("failed", { scheduledAt: day(7), status: "failed", lastError: "rejected" });
      await queue("lost", {
        scheduledAt: day(6),
        status: "cancelled",
        lastError: "mailbox_disconnected",
      });
      await queue("withdrawn", { status: "cancelled", lastError: "enqueue_failed" });
      await queue("sent", { status: "sent" });
      const page = await repository.waiting(orgId, { ownerUserId: owner, limit: 3 });
      expect(page.waiting.map(({ item, at }) => [item.id, at])).toEqual([
        ["lost", time(6)],
        ["failed", time(7)],
        ["sooner", time(8)],
      ]);
      expect(page.total).toBe(4);
      const rest = await repository.waiting(orgId, {
        ownerUserId: owner,
        limit: 3,
        after: page.next ?? "",
      });
      expect(rest.waiting.map(({ message }) => message.id)).toEqual(["later-draft"]);
      expect(rest).toMatchObject({ next: null, total: null });
      expect((await repository.waiting(orgId, { ownerUserId: peer, limit: 3 })).waiting).toEqual(
        [],
      );
      const waiting = await repository.waitingOf(orgId, ["later-draft", "sent-draft"]);
      expect(waiting.map(({ item }) => item.id)).toEqual(["later"]);
      // On its record a waiting message stands where it will be sent; the sent copy replaces it.
      for (const id of ["later", "sent", "withdrawn"]) await link(`${id}-draft`, lead);
      const onRecord = async (waiting: boolean) =>
        ids(
          (
            await repository.conversations(orgId, {
              viewerId: owner,
              scope: { ...lead, waiting },
              readable: [],
              limit: 50,
            })
          ).conversations,
        );
      expect(await onRecord(true)).toEqual([["later-draft"]]);
      expect(await onRecord(false)).toEqual([]);
    });

    it("gives nothing of one organization to another", async () => {
      const a = await setup();
      await a.add("one");
      await a.link("one", lead);
      await a.queue("send");
      const orgId = randomUUID();
      const { repository } = a;
      expect(await repository.findMessage(orgId, "one")).toBeUndefined();
      expect(await repository.findMailbox(orgId, "box")).toBeUndefined();
      expect(await repository.mailboxesOf(orgId, a.owner)).toEqual([]);
      expect(await repository.links(orgId, ["one"])).toEqual([]);
      expect((await repository.contents(orgId, ["one"])).size).toBe(0);
      expect(await repository.findOutboxItem(orgId, "send")).toBeUndefined();
      expect((await repository.conversations(orgId, a.folder())).conversations).toEqual([]);
      expect(await repository.waitingOf(orgId, ["send-draft"])).toEqual([]);
    });

    it("finds what was sent from a draft in one state until it is forgotten", async () => {
      const { repository, orgId, queue } = await setup();
      const queued = await queue("send", { draftState: "state" });
      await queue("other", { draftState: "another" });
      await queue("none");
      expect(await repository.outboxOfDraft(orgId, "state")).toEqual([queued]);
      await repository.forgetDraftOf(orgId, ["send"]);
      expect(await repository.outboxOfDraft(orgId, "state")).toEqual([]);
      expect(await repository.outboxOfDraft(orgId, "another")).toHaveLength(1);
    });

    it("runs one work for a key at a time", async () => {
      const { repository, orgId } = await setup();
      let inside = 0;
      let most = 0;
      const work = () =>
        repository.transaction(orgId, "key", async () => {
          most = Math.max(most, ++inside);
          await new Promise((resolve) => setTimeout(resolve, 10));
          return --inside;
        });
      await Promise.all([work(), work(), work()]);
      expect(most).toBe(1);
      await expect(
        repository.transaction(orgId, "key", async () => {
          throw new Error("stop");
        }),
      ).rejects.toThrow("stop");
      expect(await repository.transaction(orgId, "key", async () => "next")).toBe("next");
    });
  });
}
