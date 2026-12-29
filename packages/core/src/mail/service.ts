import { NotFoundError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import type {
  ConversationPage,
  ConversationScope,
  MailMarks,
  MailRecordLink,
  MailRecordModule,
  MailRecordRef,
  MailRepository,
  RecordAddressLookup,
  WaitingPage,
} from "./types";

export interface MailServiceOptions {
  repository: MailRepository;
  recordAddressLookup: RecordAddressLookup;
  /** `module` is the key of a module with an Emails card, or the API name of any. */
  canReadRecord: (ctx: OrgContext, module: string, id: string) => boolean | Promise<boolean>;
}

export function normalizeMailAddress(address: string): string {
  return address.trim().toLowerCase();
}

/** User boundary: no admin bypass; mutations always require the mailbox owner. */
export function createMailService(context: OrgContext, options: MailServiceOptions) {
  const ctx = { ...context };
  const { repository } = options;
  const visible = (ref: MailRecordRef) =>
    options.canReadRecord({ ...ctx }, ref.module, ref.recordId);
  /** Defense in depth: an adapter that returns rows of another tenant shows nothing. */
  const ours = <T extends { organizationId: string }>(rows: readonly T[]) =>
    rows.filter((row) => row.organizationId === ctx.orgId);

  async function requireMessage(id: string, ownerOnly = false) {
    const [row] = ours(
      [await repository.findMessage(ctx.orgId, id)].flatMap((found) => found ?? []),
    );
    if (!row) throw new NotFoundError();
    const [box] = ours(
      [await repository.findMailbox(ctx.orgId, row.mailboxId)].flatMap((found) => found ?? []),
    );
    const owned = box?.ownerUserId === ctx.userId;
    if (owned) return { row, owned };
    if (!ownerOnly && box && row.sharedByOwner)
      for (const link of ours(await repository.links(ctx.orgId, [id])))
        if (await visible(link)) return { row, owned };
    throw new NotFoundError();
  }
  return {
    async getMessage(id: string) {
      return structuredClone((await requireMessage(id)).row);
    },
    /**
     * One page of what the member may read: their own mail, and what others shared if it is linked
     * to a record the member can open. A record scope is refused when the record is not readable.
     */
    async listConversations(
      scope: ConversationScope,
      page: { limit: number; after?: string },
    ): Promise<ConversationPage> {
      const readable: MailRecordRef[] = [];
      if ("folder" in scope) {
        for (const ref of await repository.sharedRecords(ctx.orgId, ctx.userId, scope.folder))
          if (await visible(ref)) readable.push(ref);
      } else if (!(await visible(scope))) throw new NotFoundError();
      const found = await repository.conversations(ctx.orgId, {
        viewerId: ctx.userId,
        scope,
        readable,
        ...page,
      });
      return {
        ...found,
        conversations: found.conversations
          .map((group) => ({ ...group, messages: ours(group.messages) }))
          .filter((group) => group.messages.length > 0),
      };
    },
    /** What the member has asked to send and has not left yet, or failed. */
    listWaiting(page: { limit: number; after?: string }): Promise<WaitingPage> {
      return repository.waiting(ctx.orgId, { ownerUserId: ctx.userId, ...page });
    },
    async listAttachments(messageId: string) {
      await requireMessage(messageId);
      return ours(await repository.attachments(ctx.orgId, [messageId]));
    },
    async listLinks(messageId: string) {
      const { owned } = await requireMessage(messageId);
      const links: MailRecordLink[] = [];
      for (const link of ours(await repository.links(ctx.orgId, [messageId])))
        if (owned || (await visible(link))) links.push(link);
      return links;
    },
    async setShared(messageId: string, shared: boolean) {
      await requireMessage(messageId, true);
      await repository.setShared(ctx.orgId, messageId, shared);
    },
    /** Read, unread and starred are the owner's: a colleague who opens shared mail changes nothing. */
    async setMarks(messageIds: readonly string[], marks: Partial<MailMarks>) {
      for (const id of messageIds) await requireMessage(id, true);
      await repository.setMarks(ctx.orgId, messageIds, marks);
    },
    async linkParticipants(messageId: string) {
      const { row } = await requireMessage(messageId, true);
      // ADR 0009 Topic 4 deliberately excludes BCC from automatic associations.
      const addresses = new Set(
        [...row.from, ...row.to, ...row.cc].map((p) => normalizeMailAddress(p.address)),
      );
      const matches = new Map<
        string,
        { module: MailRecordModule; recordId: string; ambiguous: boolean }
      >();
      for (const address of addresses) {
        const addressMatches = new Map<string, { module: MailRecordModule; recordId: string }>();
        for (const match of await options.recordAddressLookup.findByAddress(ctx.orgId, address)) {
          if (
            match.organizationId !== ctx.orgId ||
            normalizeMailAddress(match.address) !== address ||
            !["leads", "contacts", "accounts"].includes(match.module)
          )
            continue;
          addressMatches.set(JSON.stringify([match.module, match.recordId]), match);
        }
        for (const [key, match] of addressMatches) {
          matches.set(key, {
            module: match.module,
            recordId: match.recordId,
            ambiguous: addressMatches.size > 1 || matches.get(key)?.ambiguous === true,
          });
        }
      }
      const links: MailRecordLink[] = [];
      for (const match of matches.values()) {
        links.push(
          await repository.putLink({
            organizationId: ctx.orgId,
            messageId,
            module: match.module,
            recordId: match.recordId,
            source: "auto",
            ambiguous: match.ambiguous,
          }),
        );
      }
      return links;
    },
    async linkRecord(messageId: string, module: MailRecordModule, recordId: string) {
      await requireMessage(messageId, true);
      if (!(await options.canReadRecord({ ...ctx }, module, recordId))) throw new NotFoundError();
      return repository.putLink({
        organizationId: ctx.orgId,
        messageId,
        module,
        recordId,
        source: "manual",
        ambiguous: false,
      });
    },
    async unlinkRecord(messageId: string, module: MailRecordModule, recordId: string) {
      await requireMessage(messageId, true);
      await repository.removeLink(ctx.orgId, messageId, module, recordId);
    },
  };
}
