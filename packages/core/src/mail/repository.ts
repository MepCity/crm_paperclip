import { ConflictError, NotFoundError, parseInput } from "../errors";
import { type MailPlace, placeToken, readPlace } from "./paging";
import { normalizeMailAddress } from "./service";
import {
  type ConversationPage,
  DELIVERY_UNKNOWN,
  MAILBOX_DISCONNECTED,
  type MailBody,
  type MailboxSyncState,
  type MailContent,
  type MailConversation,
  type MailMarks,
  type MailMessage,
  type MailOwner,
  type MailRecordRef,
  type MailRepository,
  type MailSnapshot,
  MEMBER_REMOVED,
  mailAttachmentMetaSchema,
  mailboxAccountSchema,
  mailboxSyncStateSchema,
  mailMessageSchema,
  mailRecordLinkSchema,
  mailThreadSchema,
  type OutboxItem,
  type OutboxState,
  outboxItemSchema,
  type WaitingMail,
} from "./types";

/** The whole organization at once: only what lives in memory anyway can offer that. */
export interface InMemoryMailRepository extends MailRepository {
  read(organizationId: string): Promise<MailSnapshot>;
}

const EPOCH = "1970-01-01T00:00:00Z";
const NO_MARKS: MailMarks = { unread: false, starred: false };
const instant = (value: string | null) => (value === null ? null : Date.parse(value));
const timeOf = (row: MailMessage) => Date.parse(row.sentAt ?? row.receivedAt ?? EPOCH);
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Messages of one thread belong together, others stand alone; never across mailboxes. */
const conversationOf = (row: MailMessage) =>
  row.threadId === null ? `m:${row.id}` : `t:${row.threadId}`;
const waits = (item: OutboxItem) =>
  ["queued", "sending", "failed"].includes(item.status) ||
  (item.status === "cancelled" &&
    [MAILBOX_DISCONNECTED, MEMBER_REMOVED].includes(item.lastError ?? ""));
const isIn = (item: OutboxItem, state: OutboxState) =>
  state === "unknown"
    ? item.status === "failed" && item.lastError === DELIVERY_UNKNOWN
    : item.status === state;

/** One page of what is already in order; `direction` is that of the time, ids always ascend. */
function pageOf<T>(
  rows: readonly T[],
  placeOf: (row: T) => MailPlace,
  direction: 1 | -1,
  { limit, after }: { limit: number; after?: string },
) {
  const compare = (a: MailPlace, b: MailPlace) =>
    direction * (Date.parse(a[0]) - Date.parse(b[0])) || order(a[1], b[1]) || order(a[2], b[2]);
  const start = after === undefined ? undefined : readPlace(after);
  const left = [...rows]
    .sort((a, b) => compare(placeOf(a), placeOf(b)))
    .filter((row) => !start || compare(placeOf(row), start) > 0);
  const page = left.slice(0, limit);
  const last = page.at(-1);
  return {
    page,
    next: last && left.length > limit ? placeToken(placeOf(last)) : null,
    total: start ? null : rows.length,
  };
}

/**
 * Process-local adapter for tests and the worker's fake mode. All returned rows are detached and
 * all keys are tenant-leading. Everything that reads goes through `read`.
 */
export function createInMemoryMailRepository(): InMemoryMailRepository {
  const data: { [K in keyof MailSnapshot]: Array<MailSnapshot[K][number]> } = {
    mailboxes: [],
    threads: [],
    messages: [],
    attachments: [],
    links: [],
    outbox: [],
  };
  const syncStates = new Map<string, MailboxSyncState>();
  const bodies = new Map<string, MailBody>();
  const marks = new Map<string, MailMarks>();
  const outboxTimes = new Map<string, string>();
  const turns = new Map<string, Promise<unknown>>();
  const key = (...parts: string[]) => JSON.stringify(parts);
  function mailbox(organizationId: string, id: string) {
    const row = data.mailboxes.find((m) => m.organizationId === organizationId && m.id === id);
    if (!row) throw new NotFoundError();
    return row;
  }
  function message(organizationId: string, id: string) {
    const row = data.messages.find((m) => m.organizationId === organizationId && m.id === id);
    if (!row) throw new NotFoundError();
    return row;
  }
  const waitingMail = (item: OutboxItem, message: MailMessage): WaitingMail => {
    const at = new Date(
      item.scheduledAt ?? outboxTimes.get(key(item.organizationId, item.id)) ?? EPOCH,
    ).toISOString();
    return { item, message, at, place: placeToken([at, item.id, item.mailboxId]) };
  };
  return {
    async read(organizationId) {
      return structuredClone({
        mailboxes: data.mailboxes.filter((r) => r.organizationId === organizationId),
        threads: data.threads.filter((r) => r.organizationId === organizationId),
        messages: data.messages.filter((r) => r.organizationId === organizationId),
        attachments: data.attachments.filter((r) => r.organizationId === organizationId),
        links: data.links.filter((r) => r.organizationId === organizationId),
        outbox: data.outbox.filter((r) => r.organizationId === organizationId),
      });
    },
    async transaction(organizationId, name, work) {
      const turn = key(organizationId, name);
      const mine = (turns.get(turn) ?? Promise.resolve()).catch(() => {}).then(work);
      turns.set(turn, mine);
      try {
        return await mine;
      } finally {
        if (turns.get(turn) === mine) turns.delete(turn);
      }
    },
    async findMailbox(organizationId, mailboxId) {
      return (await this.read(organizationId)).mailboxes.find(
        (box) => box.organizationId === organizationId && box.id === mailboxId,
      );
    },
    async mailboxesOf(organizationId, ownerUserId) {
      return (await this.read(organizationId)).mailboxes
        .filter((box) => box.organizationId === organizationId && box.ownerUserId === ownerUserId)
        .sort((a, b) => order(a.id, b.id));
    },
    async owners(organizationId, mailboxIds) {
      const { mailboxes } = await this.read(organizationId);
      return new Map(
        mailboxes
          .filter((box) => mailboxIds.includes(box.id))
          .map((box): [string, MailOwner] => [
            box.id,
            { userId: box.ownerUserId, name: null, former: false },
          ]),
      );
    },
    async findMessage(organizationId, messageId) {
      return (await this.read(organizationId)).messages.find(
        (row) => row.organizationId === organizationId && row.id === messageId,
      );
    },
    async conversations(organizationId, { viewerId, scope, readable, limit, after }) {
      const all = await this.read(organizationId);
      const own = new Set(
        all.mailboxes
          .filter((box) => box.organizationId === organizationId && box.ownerUserId === viewerId)
          .map((box) => box.id),
      );
      const refOf = (ref: MailRecordRef) => key(ref.module, ref.recordId);
      const refs = new Set(("folder" in scope ? readable : [scope]).map(refOf));
      const linked = new Set(
        all.links
          .filter((link) => link.organizationId === organizationId && refs.has(refOf(link)))
          .map((link) => link.messageId),
      );
      const outbox = new Map(
        all.outbox
          .filter((item) => item.organizationId === organizationId)
          .map((item) => [item.messageId, item]),
      );
      const at = (row: MailMessage) => {
        const item = row.folder === "draft" ? outbox.get(row.id) : undefined;
        return item ? Date.parse(waitingMail(item, row).at) : timeOf(row);
      };
      const groups = new Map<string, Omit<MailConversation, "place">>();
      const lastSent = new Map<string, MailMessage>();
      for (const row of all.messages) {
        if (row.organizationId !== organizationId) continue;
        const group = key(row.mailboxId, conversationOf(row));
        if (row.folder === "sent" && own.has(row.mailboxId)) {
          const latest = lastSent.get(group);
          if (
            !latest ||
            timeOf(row) > timeOf(latest) ||
            (timeOf(row) === timeOf(latest) && order(row.id, latest.id) > 0)
          )
            lastSent.set(group, row);
        }
        if (!own.has(row.mailboxId) && !(row.sharedByOwner && linked.has(row.id))) continue;
        if ("folder" in scope ? row.folder !== scope.folder : !linked.has(row.id)) continue;
        const item = outbox.get(row.id);
        // The sent copy has taken its place, or it was taken back.
        if (row.folder === "draft" && item && !waits(item)) continue;
        if (!("folder" in scope) && (row.folder === "draft") !== (scope.waiting ?? false)) continue;
        const found = groups.get(group) ?? { mailboxId: row.mailboxId, messages: [] };
        found.messages.push(row);
        groups.set(group, found);
      }
      for (const [key, group] of groups) {
        group.messages.sort((a, b) => at(a) - at(b) || order(a.id, b.id));
        const senderId = lastSent.get(key)?.organizationAddressId;
        if (senderId) group.replyOrganizationAddressId = senderId;
      }
      const placeOf = ({ mailboxId, messages }: Omit<MailConversation, "place">): MailPlace => {
        const last = messages.at(-1) as MailMessage;
        return [new Date(at(last)).toISOString(), conversationOf(last), mailboxId];
      };
      const { page, ...rest } = pageOf([...groups.values()], placeOf, -1, { limit, after });
      return {
        conversations: page.map((group) => ({ ...group, place: placeToken(placeOf(group)) })),
        ...rest,
      } satisfies ConversationPage;
    },
    async sharedRecords(organizationId, viewerId, folder) {
      const all = await this.read(organizationId);
      const others = new Set(
        all.mailboxes.filter((box) => box.ownerUserId !== viewerId).map((box) => box.id),
      );
      const shared = new Set(
        all.messages
          .filter((row) => row.folder === folder && row.sharedByOwner && others.has(row.mailboxId))
          .map((row) => row.id),
      );
      const refs = all.links
        .filter((link) => link.organizationId === organizationId && shared.has(link.messageId))
        .map(({ module, recordId }) => ({ module, recordId }));
      return [...new Map(refs.map((ref) => [key(ref.module, ref.recordId), ref])).values()];
    },
    async hasReply(organizationId, { module, recordId, address, since }) {
      const { links, messages } = await this.read(organizationId);
      const linked = new Set(
        links
          .filter((link) => link.module === module && link.recordId === recordId)
          .map((link) => link.messageId),
      );
      return messages.some(
        (row) =>
          row.folder === "inbox" &&
          (row.receivedAt === null || Date.parse(row.receivedAt) >= since.getTime()) &&
          (linked.has(row.id) ||
            (address !== null &&
              row.from.some(
                (from) => normalizeMailAddress(from.address) === normalizeMailAddress(address),
              ))),
      );
    },
    async setMarks(organizationId, messageIds, change) {
      for (const id of messageIds) message(organizationId, id);
      for (const id of messageIds) {
        const place = key(organizationId, id);
        marks.set(place, { ...(marks.get(place) ?? NO_MARKS), ...change });
      }
    },
    async putBody(organizationId, mailboxId, ref, body) {
      mailbox(organizationId, mailboxId);
      const place = key(organizationId, mailboxId, ref);
      if (!bodies.has(place)) bodies.set(place, structuredClone(body));
    },
    async contents(organizationId, messageIds, metadataOnly = false) {
      const wanted = new Set(messageIds);
      const found = new Map<string, MailContent>();
      for (const row of (await this.read(organizationId)).messages) {
        if (row.organizationId !== organizationId || !wanted.has(row.id)) continue;
        const body =
          !metadataOnly &&
          row.bodyRef &&
          bodies.get(key(organizationId, row.mailboxId, row.bodyRef));
        found.set(row.id, {
          ...(body ? structuredClone(body) : { body: "" }),
          ...(marks.get(key(organizationId, row.id)) ?? NO_MARKS),
        });
      }
      return found;
    },
    async attachments(organizationId, messageIds) {
      const wanted = new Set(messageIds);
      return (await this.read(organizationId)).attachments.filter(
        (row) => row.organizationId === organizationId && wanted.has(row.messageId),
      );
    },
    async links(organizationId, messageIds) {
      const wanted = new Set(messageIds);
      return (await this.read(organizationId)).links.filter(
        (row) => row.organizationId === organizationId && wanted.has(row.messageId),
      );
    },
    async moveLinks(organizationId, from, to) {
      const { links } = await this.read(organizationId);
      for (const link of links) {
        if (link.module !== from.module || link.recordId !== from.recordId) continue;
        await this.putLink({ ...link, ...to });
        await this.removeLink(organizationId, link.messageId, from.module, from.recordId);
      }
    },
    async findOutboxItem(organizationId, id) {
      return (await this.read(organizationId)).outbox.find(
        (row) => row.organizationId === organizationId && row.id === id,
      );
    },
    async outboxOfDraft(organizationId, draftState) {
      return (await this.read(organizationId)).outbox.filter(
        (row) => row.draftState === draftState,
      );
    },
    async forgetDraftOf(organizationId, ids) {
      for (const row of data.outbox)
        if (row.organizationId === organizationId && ids.includes(row.id)) delete row.draftState;
    },
    async moveOutboxItem(organizationId, id, from, change, planned) {
      const row = data.outbox.find((r) => r.organizationId === organizationId && r.id === id);
      if (!row || !from.some((state) => isIn(row, state))) return undefined;
      if (planned !== undefined && instant(planned) !== instant(row.scheduledAt)) return undefined;
      Object.assign(row, parseInput(outboxItemSchema, { ...row, ...change }));
      return structuredClone(row);
    },
    async waiting(organizationId, { ownerUserId, ...query }) {
      const all = await this.read(organizationId);
      const own = new Set((await this.mailboxesOf(organizationId, ownerUserId)).map((b) => b.id));
      const rows = all.outbox.flatMap((item) => {
        const row = all.messages.find((entry) => entry.id === item.messageId);
        return row && own.has(item.mailboxId) && waits(item) ? [waitingMail(item, row)] : [];
      });
      const { page, ...rest } = pageOf(
        rows,
        ({ at, item }) => [at, item.id, item.mailboxId],
        1,
        query,
      );
      return { waiting: page, ...rest };
    },
    async waitingOf(organizationId, messageIds) {
      const wanted = new Set(messageIds);
      const { outbox, messages } = await this.read(organizationId);
      return outbox.flatMap((item) => {
        const row = messages.find((entry) => entry.id === item.messageId);
        return row && wanted.has(row.id) && waits(item) ? [waitingMail(item, row)] : [];
      });
    },
    async createMailbox(input) {
      const row = parseInput(mailboxAccountSchema, input);
      if (
        data.mailboxes.some(
          (r) =>
            r.organizationId === row.organizationId &&
            (r.id === row.id || r.ownerUserId === row.ownerUserId),
        )
      ) {
        throw new ConflictError("A personal mailbox already exists.");
      }
      data.mailboxes.push(row);
      return structuredClone(row);
    },
    async connectMailbox(organizationId, mailboxId, address, credentialRef) {
      const box = mailbox(organizationId, mailboxId);
      Object.assign(
        box,
        parseInput(mailboxAccountSchema, {
          ...box,
          address,
          credentialRef,
          status: "connected",
          lastError: null,
        }),
      );
    },
    async disconnectMailbox(organizationId, mailboxId) {
      const box = mailbox(organizationId, mailboxId);
      Object.assign(box, { status: "disconnected", lastError: null, credentialRef: null });
      for (const item of data.outbox) {
        if (
          item.organizationId === organizationId &&
          item.mailboxId === mailboxId &&
          item.status === "queued"
        )
          Object.assign(item, { status: "cancelled", lastError: MAILBOX_DISCONNECTED });
      }
    },
    async getSyncState(organizationId, mailboxId, folder) {
      mailbox(organizationId, mailboxId);
      return structuredClone(
        syncStates.get(key(organizationId, mailboxId, folder)) ?? {
          organizationId,
          mailboxId,
          folder,
          cursor: null,
          lastSyncedAt: null,
          lastError: null,
        },
      );
    },
    async putSyncState(input) {
      const row = parseInput(mailboxSyncStateSchema, input);
      mailbox(row.organizationId, row.mailboxId);
      syncStates.set(key(row.organizationId, row.mailboxId, row.folder), row);
      return structuredClone(row);
    },
    async setMailboxStatus(organizationId, mailboxId, status, lastError) {
      const box = mailbox(organizationId, mailboxId);
      const updated = parseInput(mailboxAccountSchema, { ...box, status, lastError });
      Object.assign(box, updated);
    },
    async putThread(input) {
      const row = parseInput(mailThreadSchema, input);
      mailbox(row.organizationId, row.mailboxId);
      const index = data.threads.findIndex(
        (r) => r.organizationId === row.organizationId && r.id === row.id,
      );
      if (index >= 0 && data.threads[index]?.mailboxId !== row.mailboxId) {
        throw new ConflictError("A thread cannot move between mailboxes.");
      }
      if (index < 0) data.threads.push(row);
      else data.threads[index] = row;
      return structuredClone(row);
    },
    async upsertMessage(input) {
      const row = parseInput(mailMessageSchema, input);
      mailbox(row.organizationId, row.mailboxId);
      const existing = data.messages.find(
        (r) =>
          r.organizationId === row.organizationId &&
          r.mailboxId === row.mailboxId &&
          r.providerMessageKey === row.providerMessageKey,
      );
      if (existing) return structuredClone(existing);
      if (data.messages.some((r) => r.organizationId === row.organizationId && r.id === row.id)) {
        throw new ConflictError("A message with this ID already exists.");
      }
      if (
        row.threadId !== null &&
        !data.threads.some(
          (r) =>
            r.organizationId === row.organizationId &&
            r.mailboxId === row.mailboxId &&
            r.id === row.threadId,
        )
      )
        throw new NotFoundError();
      // Only the owner action may publish mail; connector input cannot bypass Q8.
      row.sharedByOwner = false;
      data.messages.push(row);
      return structuredClone(row);
    },
    async putAttachment(input) {
      const row = parseInput(mailAttachmentMetaSchema, input);
      message(row.organizationId, row.messageId);
      const index = data.attachments.findIndex(
        (r) => r.organizationId === row.organizationId && r.id === row.id,
      );
      if (index >= 0 && data.attachments[index]?.messageId !== row.messageId) {
        throw new ConflictError("An attachment cannot move between messages.");
      }
      if (index < 0) data.attachments.push(row);
      else data.attachments[index] = row;
      return structuredClone(row);
    },
    async putOutboxItem(input) {
      const row = parseInput(outboxItemSchema, input);
      const parent = message(row.organizationId, row.messageId);
      if (parent.mailboxId !== row.mailboxId) throw new NotFoundError();
      const index = data.outbox.findIndex(
        (r) => r.organizationId === row.organizationId && r.id === row.id,
      );
      if (
        index >= 0 &&
        (data.outbox[index]?.messageId !== row.messageId ||
          data.outbox[index]?.mailboxId !== row.mailboxId)
      ) {
        throw new ConflictError("An outbox item cannot move between messages.");
      }
      if (index < 0) {
        data.outbox.push(row);
        outboxTimes.set(key(row.organizationId, row.id), new Date().toISOString());
      } else data.outbox[index] = row;
      return structuredClone(row);
    },
    async setShared(organizationId, messageId, shared) {
      message(organizationId, messageId).sharedByOwner = shared;
    },
    async putLink(input) {
      const row = parseInput(mailRecordLinkSchema, input);
      message(row.organizationId, row.messageId);
      const index = data.links.findIndex(
        (r) =>
          r.organizationId === row.organizationId &&
          r.messageId === row.messageId &&
          r.module === row.module &&
          r.recordId === row.recordId,
      );
      // Automatic relinking must not replace a deliberate manual association.
      const existing = data.links[index];
      if (existing?.source === "manual" && row.source === "auto") {
        return structuredClone(existing);
      }
      if (index < 0) data.links.push(row);
      else data.links[index] = row;
      return structuredClone(row);
    },
    async removeLink(organizationId, messageId, module, recordId) {
      message(organizationId, messageId);
      const index = data.links.findIndex(
        (r) =>
          r.organizationId === organizationId &&
          r.messageId === messageId &&
          r.module === module &&
          r.recordId === recordId,
      );
      if (index >= 0) data.links.splice(index, 1);
    },
  };
}
