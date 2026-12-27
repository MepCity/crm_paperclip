import { resolveAllowedType } from "../../../attachments/file-policy";
import { sanitizeAttachmentFilename } from "../../attachments/filename";
import { classifyAutomated } from "../../auto-submitted";
import { type CidPart, rewriteCidReferences } from "../../cid-references";
import { parseDeliveryStatus } from "../../dsn";
import { decodeEncodedWords } from "../../encoded-words";
import { htmlToPlainText } from "../../html-text";
import { sanitizeInboundHtml } from "../../inbound-html";
import { parseMailDate } from "../../mail-date";
import {
  decodeMimeText,
  MimeParseError,
  type ParsedMimeMessage,
  parseHeaderParams,
  parseMimeMessage,
} from "../../mime-parse";
import {
  MAX_INBOUND_ATTACHMENT_BYTES,
  MAX_REPLY_TO_ADDRESSES,
  type MailBody,
  mailParticipantSchema,
} from "../../types";
import {
  folderOf,
  type GmailMessage,
  type GmailPart,
  mapGmailMessage,
  parseAddressList,
} from "./mapping";
import { ConnectorError, type ConnectorMailbox } from "./port";

const WHOLE_MESSAGE_BYTES = 25 * 1024 * 1024;
const CONTENT_RESPONSE_BYTES = 36 * 1024 * 1024;
const PAGE_SIZE = 16;

export type GmailRead = (
  mailbox: ConnectorMailbox,
  path: string,
  units: number,
  signal: AbortSignal,
  maxResponseBytes?: number,
) => Promise<unknown>;

export type ReceiveProgress = {
  cursor: string;
  windowStart?: number;
  page?: string;
  ids?: string[];
  following?: string;
  head?: string;
  recoverAfter?: string;
  recoverScan?: boolean;
  edits?: Record<string, string[]>;
};

type HistoryEvent = {
  messages?: { id: string }[];
  messagesAdded?: { message: { id: string } }[];
  messagesDeleted?: { message: { id: string } }[];
  labelsAdded?: { message: { id: string }; labelIds?: string[] }[];
  labelsRemoved?: { message: { id: string }; labelIds?: string[] }[];
};

export function httpStatus(error: unknown): number | undefined {
  return (error as { httpStatus?: number } | null)?.httpStatus;
}

const messagePath = (id: string) => `messages/${encodeURIComponent(id)}`;

export function gmailReceiving(read: GmailRead) {
  const full = async (box: ConnectorMailbox, id: string, signal: AbortSignal) =>
    (await read(
      box,
      `${messagePath(id)}?format=full`,
      60,
      signal,
      CONTENT_RESPONSE_BYTES,
    )) as GmailMessage;

  async function loadContent(box: ConnectorMailbox, id: string, signal: AbortSignal) {
    const message = await full(box, id, signal);
    if (!folderOf(message.labelIds)) return null;
    const deliveryReport = message.payload?.mimeType === "multipart/report";
    const externalBody = mimeParts(message.payload).some(
      ({ part }) =>
        !part.filename &&
        part.body?.attachmentId &&
        (part.mimeType === "text/plain" || part.mimeType === "text/html"),
    );
    let parsed: ParsedMimeMessage | undefined;
    let bounced = false;
    if ((deliveryReport || externalBody) && (message.sizeEstimate ?? 0) <= WHOLE_MESSAGE_BYTES) {
      const result = (await read(
        box,
        `${messagePath(id)}?format=raw`,
        60,
        signal,
        CONTENT_RESPONSE_BYTES,
      )) as { raw?: string; labelIds?: string[] };
      if (result.labelIds && !folderOf(result.labelIds)) return null;
      if (result.raw) {
        const raw = Buffer.from(result.raw, "base64url");
        try {
          if (externalBody) parsed = parseMimeMessage(raw);
          if (deliveryReport) bounced = parseDeliveryStatus(raw.toString("utf8")) !== null;
        } catch (error) {
          if (!(error instanceof MimeParseError)) throw error;
          throw new ConnectorError("permanent");
        }
      }
    }
    const mapped = mapReceivedContent(box, id, message, parsed);
    return mapped && { ...mapped, automated: mapped.automated || bounced };
  }

  return {
    async receiveStart(
      box: ConnectorMailbox,
      now: number,
      signal: AbortSignal,
    ): Promise<ReceiveProgress> {
      const profile = (await read(box, "profile", 1, signal)) as { historyId?: string };
      if (!profile.historyId) throw new ConnectorError("permanent");
      return { cursor: profile.historyId, windowStart: Math.floor(now / 1000) - 30 * 86400 };
    },

    async receivePage(box: ConnectorMailbox, progress: ReceiveProgress, signal: AbortSignal) {
      const params = new URLSearchParams({ maxResults: String(PAGE_SIZE) });
      if (progress.page) params.set("pageToken", progress.page);
      const initial = progress.windowStart !== undefined;
      if (initial) {
        params.set(
          "q",
          `after:${progress.windowStart} {in:inbox in:sent} -in:spam -in:trash -in:drafts`,
        );
      } else params.set("startHistoryId", progress.cursor);
      const data = (await read(
        box,
        `${initial ? "messages" : "history"}?${params}`,
        initial ? 5 : 2,
        signal,
      )) as {
        messages?: { id: string }[];
        history?: HistoryEvent[];
        historyId?: string;
        nextPageToken?: string;
      };
      const events = data.history ?? [];
      const ids =
        data.messages ??
        events.flatMap((event) => [
          ...(event.messages ?? []),
          ...[
            event.messagesAdded,
            event.messagesDeleted,
            event.labelsAdded,
            event.labelsRemoved,
          ].flatMap((changes) => (changes ?? []).map(({ message }) => message)),
        ]);
      const edits: Record<string, string[]> = Object.create(null);
      for (const event of events) {
        for (const change of [...(event.labelsAdded ?? []), ...(event.labelsRemoved ?? [])]) {
          const marks = (change.labelIds ?? []).filter(
            (label) => label === "UNREAD" || label === "STARRED",
          );
          if (marks.length) {
            edits[change.message.id] = [
              ...new Set([...(edits[change.message.id] ?? []), ...marks]),
            ];
          }
        }
      }
      return {
        ...progress,
        ids: [...new Set(ids.map(({ id }) => id))],
        edits,
        following: data.nextPageToken,
        head: initial ? progress.cursor : (data.historyId ?? progress.cursor),
      };
    },

    async receiveLabels(box: ConnectorMailbox, id: string, signal: AbortSignal) {
      try {
        const res = (await read(
          box,
          `${messagePath(id)}?format=minimal`,
          20,
          signal,
        )) as GmailMessage;
        if (res.id !== id) throw new ConnectorError("permanent");
        return res.labelIds ?? [];
      } catch (error) {
        if (httpStatus(error) === 404) return [];
        throw error;
      }
    },

    async receiveContent(box: ConnectorMailbox, id: string, signal: AbortSignal) {
      try {
        return await loadContent(box, id, signal);
      } catch (error) {
        if (error instanceof ConnectorError || signal.aborted) throw error;
        throw new ConnectorError("permanent");
      }
    },

    async receiveAttachment(
      box: ConnectorMailbox,
      id: string,
      partKey: string,
      signal: AbortSignal,
    ) {
      const status = (await read(
        box,
        `${messagePath(id)}?format=minimal`,
        20,
        signal,
      )) as GmailMessage;
      if (status.labelIds?.some((label) => ["TRASH", "SPAM", "DRAFT"].includes(label))) return null;
      if (partKey.startsWith("id:")) {
        const part = (await read(
          box,
          `${messagePath(id)}/attachments/${encodeURIComponent(partKey.slice(3))}`,
          20,
          signal,
          CONTENT_RESPONSE_BYTES,
        )) as { data?: string };
        return part.data ? Buffer.from(part.data, "base64url") : null;
      }
      const message = await full(box, id, signal);
      const part = mimeParts(message.payload).find(({ key }) => key === partKey)?.part;
      return part?.body?.data ? Buffer.from(part.body.data, "base64url") : null;
    },
  };
}

function mimeParts(root: GmailPart | undefined) {
  const parts: { part: GmailPart; key: string }[] = [];
  function walk(part: GmailPart, key: string, depth: number) {
    if (depth > 20 || parts.length >= 500) throw new ConnectorError("permanent");
    if (part.parts?.length) {
      for (const [index, child] of part.parts.entries()) {
        walk(child, `${key}.${index}`, depth + 1);
      }
    } else parts.push({ part, key });
  }
  if (root) walk(root, "part", 0);
  return parts;
}

const header = (part: GmailPart, name: string) =>
  part.headers
    ?.find((entry) => entry.name.toLowerCase() === name)
    ?.value.replace(/\r?\n[\t ]+/g, " ");

function text(value: string) {
  return value.replaceAll("\0", "");
}

const MAX_HEADER_ID = 998;
const MAX_ADDRESS = 320;

export function mapReceivedContent(
  box: ConnectorMailbox,
  id: string,
  message: GmailMessage,
  fallbackBody?: Pick<ParsedMimeMessage, "text" | "html">,
) {
  if (!folderOf(message.labelIds)) return null;
  const opaque = /^[A-Za-z0-9_-]{1,120}$/;
  if (message.id !== id || !opaque.test(id) || !opaque.test(message.threadId) || !message.payload) {
    throw new ConnectorError("permanent");
  }
  const headers = (message.payload.headers ?? []).map(({ name, value }) => ({
    name,
    value: text(value.replace(/\r?\n[\t ]+/g, " ")),
  }));
  const fallback = parseMailDate(
    headers.find(({ name }) => name.toLowerCase() === "date")?.value ?? "",
  );
  if (!message.internalDate && fallback !== null) {
    message = { ...message, internalDate: String(fallback) };
  }
  const mapped = mapGmailMessage(box.organizationId, box.id, {
    ...message,
    payload: { headers },
  });
  if (!mapped) throw new ConnectorError("permanent");
  mapped.message.subject = text(decodeEncodedWords(mapped.message.subject));
  mapped.message.summary = text(mapped.message.summary);
  // The sender writes these headers. One too long for a header line identifies no message, and too
  // long for its index it would stop every later message of the mailbox.
  for (const name of ["messageIdHeader", "inReplyTo"] as const) {
    if ((mapped.message[name]?.length ?? 0) > MAX_HEADER_ID) mapped.message[name] = null;
  }
  const replyTo = parseAddressList(
    headers.find(({ name }) => name.toLowerCase() === "reply-to")?.value,
  )
    .filter((person) => mailParticipantSchema.safeParse(person).success)
    .slice(0, MAX_REPLY_TO_ADDRESSES);
  if (replyTo.length) mapped.message.replyTo = replyTo;
  for (const participant of [
    ...mapped.message.from,
    ...mapped.message.to,
    ...mapped.message.cc,
    ...replyTo,
  ]) {
    if (participant.name) participant.name = text(decodeEncodedWords(participant.name));
  }
  for (const list of ["from", "to", "cc"] as const) {
    mapped.message[list] = mapped.message[list].filter(
      (person) =>
        person.address.length <= MAX_ADDRESS && mailParticipantSchema.safeParse(person).success,
    );
  }
  if (!mapped.message.from.length) throw new ConnectorError("permanent");
  // Gmail lists BCC for some sent messages. Incoming matching and reading never use it.
  mapped.message.bcc = [];

  const attachments: {
    key: string;
    name: string;
    size: number;
    contentType: string;
    keep: boolean;
  }[] = [];
  const cidMap: Record<string, string> = Object.create(null);
  const cidParts: CidPart[] = [];
  let plain = fallbackBody?.text ? text(fallbackBody.text) : undefined;
  let html = fallbackBody?.html ? text(fallbackBody.html) : undefined;
  let size = 0;
  for (const { part, key } of mimeParts(message.payload)) {
    const declared = part.body?.size ?? 0;
    if (!Number.isSafeInteger(declared) || declared < 0) throw new ConnectorError("permanent");
    const encoded = part.body?.data;
    const bytes = Math.max(
      declared,
      encoded ? Math.floor((encoded.replace(/=+$/, "").length * 3) / 4) : 0,
    );
    size += bytes;
    const type = part.mimeType ?? "application/octet-stream";
    const disposition = parseHeaderParams(header(part, "content-disposition"));
    const name = part.filename || disposition.params.get("filename");
    const cid = header(part, "content-id")?.trim().replace(/^<|>$/g, "");
    if (
      !name &&
      !cid &&
      disposition.value !== "attachment" &&
      ["text/html", "text/plain"].includes(type)
    ) {
      if (part.body?.data && bytes <= WHOLE_MESSAGE_BYTES) {
        const decoded = text(
          decodeMimeText(Buffer.from(part.body.data, "base64url"), header(part, "content-type")),
        );
        if (type === "text/plain") plain ??= decoded;
        else html ??= decoded;
      }
      continue;
    }
    if (!bytes && !name) continue;
    const index = attachments.length;
    const filename = sanitizeAttachmentFilename(
      name
        ? text(decodeEncodedWords(name))
        : type.replace("image/jpeg", "image/jpg").replace("/", "."),
      { contentType: type },
    );
    let allowed = true;
    try {
      resolveAllowedType({
        fileName: filename,
        mediaType: type === "application/octet-stream" ? undefined : type,
      });
    } catch {
      allowed = false;
    }
    const keep =
      allowed &&
      bytes <= MAX_INBOUND_ATTACHMENT_BYTES &&
      Boolean(part.body?.attachmentId || part.body?.data);
    attachments.push({
      key: part.body?.attachmentId ? `id:${part.body.attachmentId}` : key,
      name: filename,
      size: bytes,
      contentType: type,
      keep,
    });
    if (cid && keep && /^image\/(?:jpeg|png|gif)$/.test(type)) {
      const token = `inbound-${index}`;
      cidMap[token] = `cid:${token}`;
      cidParts.push({ contentId: cid, url: `cid:${token}` });
    }
  }

  const oversized =
    size > WHOLE_MESSAGE_BYTES || (message.sizeEstimate ?? 0) > CONTENT_RESPONSE_BYTES;
  const cleaned =
    html && !oversized
      ? sanitizeInboundHtml(rewriteCidReferences(html, cidParts).html, { cidMap }).html
      : undefined;
  const body: MailBody = {
    body: oversized ? "" : (plain ?? (cleaned ? htmlToPlainText(cleaned) : "")),
    ...(cleaned ? { bodyHtml: cleaned } : {}),
  };
  return {
    ...mapped,
    body,
    oversized,
    attachments: attachments.map((part) => (oversized ? { ...part, keep: false } : part)),
    labels: message.labelIds ?? [],
    automated: classifyAutomated(
      Object.fromEntries(headers.map(({ name, value }) => [name, value])),
    ).automated,
  };
}
