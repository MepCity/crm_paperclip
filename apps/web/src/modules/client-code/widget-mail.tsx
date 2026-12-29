"use client";

import { resolveAllowedType } from "@crm/core/attachments/file-policy";
import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { cleanDocumentName } from "@crm/core/documents/names";
import { parseRecipientList } from "@crm/core/mail/recipient-list";
import { createContext, type ReactNode, useCallback, useEffect, useRef } from "react";
import { z } from "zod";
import type { MessageKey } from "@/i18n/catalogs";
import { fetchComposeSenders } from "@/modules/emails/compose/http-port";
import { escapeHtml, type MessageDraftSeed } from "@/modules/emails/message-compose";

/** Why no window opened. `code` is for the widget, the sentence for the person. */
export interface MailRefusal {
  code: string;
  text: MessageKey;
}

const mailSchema = z.strictObject({
  to: z.union([z.string(), z.array(z.string())]).optional(),
  subject: z.string().max(CLIENT_CODE_LIMITS.mailSubjectLength).default(""),
  text: z.string().max(CLIENT_CODE_LIMITS.mailTextLength).default(""),
  files: z
    .array(
      z.strictObject({
        name: z.string(),
        type: z.string().max(200),
        size: z.number().int().nonnegative(),
      }),
    )
    .max(CLIENT_CODE_LIMITS.mailFiles)
    .default([]),
});

/** Control characters, and marks that make a text read differently from what it is. */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;

/** What a widget asks to have written, as untrusted input: plain text, addresses and files. */
export function readMail(
  request: readonly unknown[],
  bytes: ArrayBuffer | undefined,
): MessageDraftSeed | MailRefusal {
  const mail = mailSchema.safeParse(request[0]).data;
  if (!mail || request.length !== 1)
    return { code: "invalid_request", text: "clientCode.widgets.request" };
  const size = mail.files.reduce((sum, file) => sum + file.size, 0);
  if (size > CLIENT_CODE_LIMITS.fileBytes)
    return { code: "file_too_large", text: "clientCode.widgets.mail.files" };
  if (size !== (bytes?.byteLength ?? 0))
    return { code: "invalid_request", text: "clientCode.widgets.request" };
  const { recipients, invalid } = parseRecipientList([mail.to ?? []].flat().join(","));
  if (invalid.length) return { code: "validation", text: "clientCode.widgets.mail.recipient" };
  if (recipients.length > 100) return { code: "validation", text: "modules.emails.recipientLimit" };
  let start = 0;
  const initialFiles: File[] = [];
  try {
    for (const { name: given, type, size } of mail.files) {
      const name = cleanDocumentName(given);
      resolveAllowedType({ fileName: name, mediaType: type });
      initialFiles.push(new File(bytes ? [bytes.slice(start, start + size)] : [], name, { type }));
      start += size;
    }
  } catch {
    return { code: "validation", text: "modules.emails.attachmentTypeError" };
  }
  const text = mail.text
    .replace(/\r\n?/g, "\n")
    .replace(HIDDEN, (mark) => (mark === "\n" || mark === "\t" ? mark : ""))
    .trim();
  return {
    // Only addresses: a name could pretend to be somebody else.
    ...(mail.to === undefined
      ? {}
      : {
          recipient: recipients.length
            ? { address: recipients.map(({ address }) => address).join("; ") }
            : null,
        }),
    initialMessage: {
      subject: mail.subject.replace(HIDDEN, " ").replace(/\s+/g, " ").trim(),
      bodyHtml: text
        ? `<p>${escapeHtml(text)
            .replace(/\n{2,}/g, "</p><p><br></p><p>")
            .replaceAll("\n", "<br>")}</p>`
        : "",
    },
    initialFiles,
  };
}

export type OpenWidgetMail = (mail: MessageDraftSeed) => Promise<MailRefusal | null>;

/** Given by a page with a compose window for its record, for the widgets that stand on it. */
export const WidgetMailContext = createContext<OpenWidgetMail | null>(null);

/**
 * Lets the widgets of a record page open its compose window, where the person could. The person
 * reads, changes and sends the message there; the widget hears only whether the window opened.
 */
export function WidgetMail({
  children,
  ...page
}: {
  children: ReactNode;
  recordId: string;
  /** The profile or the lock of the record does not let the person write from here. */
  refused: "permission_denied" | "record_locked" | null;
  isOpen: boolean;
  onOpen: (mail: MessageDraftSeed) => void;
}) {
  const latest = useRef(page);
  useEffect(() => {
    latest.current = page;
  });
  const opening = useRef(false);
  const open: OpenWidgetMail = useCallback(async (mail) => {
    const { recordId } = latest.current;
    /** What the page knows at this moment. */
    const stopped = (): MailRefusal | null => {
      const now = latest.current;
      // The person went on while this was asked.
      if (now.recordId !== recordId)
        return { code: "not_here", text: "clientCode.widgets.mail.notHere" };
      if (now.refused)
        return {
          code: now.refused,
          text:
            now.refused === "record_locked"
              ? "serverErrors.messages.recordLockedAction"
              : "serverErrors.messages.mailNotPermitted",
        };
      return now.isOpen ? { code: "busy", text: "clientCode.widgets.mail.open" } : null;
    };
    const refusal = stopped();
    if (refusal) return refusal;
    if (opening.current) return { code: "busy", text: "clientCode.widgets.mail.open" };
    // A click inside the frame counts for the page around it. An older browser cannot tell.
    if (navigator.userActivation?.isActive === false)
      return { code: "click_needed", text: "clientCode.widgets.mail.click" };
    opening.current = true;
    try {
      const { data, sending, selection } = await fetchComposeSenders();
      if (sending === "closed")
        return { code: "mail_sending_closed", text: "serverErrors.messages.mailSendingClosed" };
      if (!data.length)
        return {
          code: "mail_not_connected",
          text: selection?.defaultUnavailable
            ? "modules.emails.defaultSenderUnavailable"
            : "clientCode.widgets.mail.notConnected",
        };
      // Nothing is waited for between this and the window.
      const late = stopped();
      if (late) return late;
      latest.current = { ...latest.current, isOpen: true };
      latest.current.onOpen(mail);
      return null;
    } finally {
      opening.current = false;
    }
  }, []);
  return <WidgetMailContext.Provider value={open}>{children}</WidgetMailContext.Provider>;
}
