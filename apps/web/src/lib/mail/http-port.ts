import { ValidationError } from "@crm/core/errors";
import { type ApiFetchFn, apiFetch } from "@/lib/api/client/fetch";
import { UnexpectedApiError } from "@/lib/api/wire/errors";
import {
  type EmailAddress,
  type EmailConversation,
  type EmailFolder,
  emailFolders,
  emailSendStates,
} from "@/modules/emails/inbox/view-model";

export type MailConversationsResponse = {
  connected: boolean;
  accessEnded?: boolean;
  sync?: { lastAt: string | null };
  data: EmailConversation[];
  /** `after` of the next page, if there is one. */
  next?: string;
  /** Of all pages; only on the first one and only if there are more. */
  total?: number;
};
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === "string";
const address = (v: unknown): v is EmailAddress => record(v) && string(v.name) && string(v.address);
const attachment = (v: unknown) =>
  record(v) && string(v.id) && string(v.name) && string(v.sizeLabel);
const list = (v: unknown, guard: (v: unknown) => boolean) => Array.isArray(v) && v.every(guard);
const message = (v: unknown) =>
  record(v) &&
  string(v.id) &&
  address(v.from) &&
  list(v.to, address) &&
  list(v.cc, address) &&
  string(v.date) &&
  /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v.date) &&
  Number.isFinite(Date.parse(v.date)) &&
  string(v.body) &&
  list(v.attachments, attachment);
function conversation(v: unknown): v is EmailConversation {
  return (
    record(v) &&
    string(v.id) &&
    emailFolders.some((f) => f.id === v.folder) &&
    string(v.subject) &&
    string(v.snippet) &&
    typeof v.unread === "boolean" &&
    (v.starred === undefined || typeof v.starred === "boolean") &&
    (v.shared === undefined || typeof v.shared === "boolean") &&
    (v.owner === undefined ||
      (record(v.owner) && string(v.owner.name) && typeof v.owner.former === "boolean")) &&
    (v.replySenderId === undefined || string(v.replySenderId)) &&
    (v.state === undefined || emailSendStates.some((state) => state === v.state)) &&
    Array.isArray(v.messages) &&
    v.messages.length > 0 &&
    v.messages.every(message)
  );
}

/** Browser convenience; server callers and tests supply an organization-bound fetcher. */
const browserFetch: ApiFetchFn = (path, options) => {
  const slug =
    typeof window === "undefined"
      ? undefined
      : window.location.pathname.match(/^\/crm\/([^/]+)\//)?.[1];
  if (!slug) throw new Error("Mail requests require an organization-bound fetcher.");
  return apiFetch(decodeURIComponent(slug), path, options);
};

export type MailRecordModule =
  | "Leads"
  | "Contacts"
  | "Accounts"
  | "Deals"
  | "Quotes"
  | "Invoices"
  | "Sales_Orders"
  | "Purchase_Orders"
  | "Vendors"
  | "Cases";

function readResponse(body: unknown, folder?: EmailFolder): MailConversationsResponse {
  if (
    !record(body) ||
    typeof body.connected !== "boolean" ||
    !Array.isArray(body.data) ||
    !body.data.every(conversation) ||
    (folder !== undefined && body.data.some((row) => row.folder !== folder)) ||
    (!folder && !body.connected && body.data.length > 0) ||
    (body.next !== undefined && !string(body.next)) ||
    (body.total !== undefined && !Number.isInteger(body.total))
  )
    throw new Error("Malformed mail response");
  return {
    connected: body.connected,
    ...(body.accessEnded === true ? { accessEnded: true } : {}),
    ...(record(body.sync) && (body.sync.lastAt === null || string(body.sync.lastAt))
      ? { sync: { lastAt: body.sync.lastAt } }
      : {}),
    data: body.data,
    ...(body.next === undefined ? {} : { next: body.next as string }),
    ...(body.total === undefined ? {} : { total: body.total as number }),
  };
}

export async function fetchRecordConversations(
  module: MailRecordModule,
  recordId: string,
  fetchFn: ApiFetchFn = browserFetch,
  after?: string,
  /** What waits to be sent, instead of what has been sent and received. */
  waiting = false,
): Promise<MailConversationsResponse> {
  const query = new URLSearchParams({
    module,
    recordId,
    ...(waiting ? { folder: "scheduled" } : {}),
    ...(after ? { after } : {}),
  });
  return readResponse(await fetchFn(`/crm/v2.2/mail/conversations?${query}`));
}

const messagesPath = "/crm/v2.2/mail/messages";
const messagePath = (id: string) => `${messagesPath}/${encodeURIComponent(id)}`;

/** The owner's own marks, on all messages of a conversation. */
export async function markMessages(
  ids: readonly string[],
  marks: { unread?: boolean; starred?: boolean },
  fetchFn: ApiFetchFn = browserFetch,
): Promise<void> {
  await fetchFn(messagesPath, { method: "PATCH", body: { ids, ...marks } });
}
/** Whether others who can open a linked record may read the messages. */
export async function shareMessages(
  ids: readonly string[],
  shared: boolean,
  fetchFn: ApiFetchFn = browserFetch,
): Promise<void> {
  for (const id of ids)
    await fetchFn(`${messagePath(id)}/sharing`, { method: "PATCH", body: { shared } });
}
export async function rescheduleMessage(
  id: string,
  scheduledAt: string,
  fetchFn: ApiFetchFn = browserFetch,
): Promise<void> {
  await fetchFn(`${messagePath(id)}/schedule`, { method: "PUT", body: { scheduledAt } });
}
/** The message becomes a draft again; answers its id. */
export async function withdrawMessage(
  id: string,
  fetchFn: ApiFetchFn = browserFetch,
): Promise<string> {
  const body = await fetchFn(`${messagePath(id)}/schedule`, { method: "DELETE" });
  const data = record(body) ? body.data : null;
  if (!record(data) || !string(data.draftId)) throw new Error("Malformed mail response");
  return data.draftId;
}

export async function fetchConversations(
  folder: EmailFolder,
  fetchFn: ApiFetchFn = browserFetch,
  after?: string,
): Promise<MailConversationsResponse> {
  let body: unknown;
  try {
    body = await fetchFn(
      `/crm/v2.2/mail/conversations?${new URLSearchParams({ folder, ...(after ? { after } : {}) })}`,
    );
  } catch (error) {
    // INVALID_FOLDER is a route-specific wire code; preserve the shared client codec.
    if (error instanceof UnexpectedApiError && error.status === 400) {
      throw new ValidationError({ folder: ["Invalid folder."] });
    }
    throw error;
  }
  return readResponse(body, folder);
}

export function createHttpMailPort(
  orgSlug: string,
  fetcher: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
) {
  return {
    fetchConversations: (folder: EmailFolder) => fetchConversations(folder, fetcher),
    fetchRecordConversations: (module: MailRecordModule, recordId: string) =>
      fetchRecordConversations(module, recordId, fetcher),
  };
}

export async function readMessageContent(id: string) {
  const result = await browserFetch(`${messagePath(id)}/content`);
  const data = record(result) ? result.data : null;
  if (!record(data) || !string(data.body)) throw new Error("Malformed mail content");
  return {
    body: data.body,
    bodyHtml: string(data.bodyHtml) ? data.bodyHtml : undefined,
    replyTo: Array.isArray(data.replyTo) && data.replyTo.every(address) ? data.replyTo : undefined,
    inbound: data.inbound === true,
    oversized: data.oversized === true,
  };
}

export const mailAttachmentPath = (messageId: string, attachmentId: string) =>
  `${messagePath(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;

export async function refreshMailbox() {
  await browserFetch("/crm/v2.2/mail/mailboxes/receiving", { method: "PATCH" });
}
