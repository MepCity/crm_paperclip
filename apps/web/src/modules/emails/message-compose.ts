import { formatRecipientList } from "@crm/core/mail/recipient-list";
import { forwardSubject, replySubject } from "@crm/core/mail/reply";
import { useState } from "react";
import { mailAttachmentPath } from "@/lib/mail/http-port";
import { browserComposeOrg } from "./compose/http-port";
import type { MessageCompose } from "./conversation-view";
import { readFile } from "./email-images";

export type MessageDraftSeed = {
  draftId?: string;
  recipient?: { address: string } | null;
  initialMessage?: {
    subject: string;
    bodyHtml: string;
    replyToMessageId?: string;
    replySenderId?: string;
  };
  initialFiles?: File[];
};

/** A new launch gets its own window, even when the previous draft was minimised. */
export function useMessageCompose() {
  const [compose, setCompose] = useState<{ key: string; seed: MessageDraftSeed } | null>(null);
  return {
    compose,
    openCompose: (seed: MessageDraftSeed) => setCompose({ key: crypto.randomUUID(), seed }),
    closeCompose: () => setCompose((current) => (current === compose ? null : current)),
  };
}

export const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export async function seedMessageCompose(
  mode: Parameters<MessageCompose>[0],
  message: Parameters<MessageCompose>[1],
  body: string,
  subject: string,
  attribution: string,
  replySenderId?: string,
): Promise<MessageDraftSeed> {
  const bodyHtml = `<p><br></p><blockquote>${escapeHtml(attribution)}<br>${escapeHtml(
    body.slice(0, 250_000),
  ).replace(/\r?\n/g, "<br>")}</blockquote>`;
  if (mode === "reply") {
    const address =
      message.folder === "sent"
        ? message.to[0]?.address
        : formatRecipientList(message.replyTo ?? []) || message.from.address;
    return {
      recipient: address ? { address } : null,
      initialMessage: {
        subject: replySubject(subject).slice(0, 998),
        bodyHtml,
        replyToMessageId: message.id,
        replySenderId,
      },
    };
  }
  const orgSlug = browserComposeOrg();
  const initialFiles: File[] = [];
  if (orgSlug) {
    for (const attachment of message.attachments) {
      if (!attachment.downloadable) continue;
      const blob = await readFile(orgSlug, mailAttachmentPath(message.id, attachment.id));
      initialFiles.push(new File([blob], attachment.name, { type: blob.type }));
    }
  }
  return {
    recipient: null,
    initialMessage: { subject: forwardSubject(subject).slice(0, 998), bodyHtml },
    initialFiles,
  };
}
