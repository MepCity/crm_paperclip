"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime } from "@crm/core/format";
import { Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import {
  mailAttachmentPath,
  markMessages,
  readMessageContent,
  rescheduleMessage,
  shareMessages,
  withdrawMessage,
} from "@/lib/mail/http-port";
import { draftsChanged } from "./compose/drafts-port";
import { browserComposeOrg } from "./compose/http-port";
import { emailFrameDocument, readFile } from "./email-images";
import type { EmailAddress, EmailConversation, EmailMessage } from "./inbox/view-model";
import { ScheduleDialog } from "./schedule-dialog";

/** What the reader of a message can do with their own mail. */
export interface MailActions {
  mark: typeof markMessages;
  share: typeof shareMessages;
  reschedule: typeof rescheduleMessage;
  withdraw: typeof withdrawMessage;
}
const httpActions: MailActions = {
  mark: markMessages,
  share: shareMessages,
  reschedule: rescheduleMessage,
  withdraw: withdrawMessage,
};

/** A conversation's own marks changed, or it no longer stands where it stood in its list. */
export type ConversationChange =
  | Partial<Pick<EmailConversation, "unread" | "starred" | "shared">>
  | "moved";

function addressLabel(person: EmailAddress) {
  return person.name ? `${person.name} <${person.address}>` : person.address;
}

const stateLabels = {
  scheduled: "modules.emails.stateScheduled",
  sending: "modules.emails.stateSending",
  failed: "modules.emails.stateFailed",
  stopped: "modules.emails.stateStopped",
  opted_out: "modules.emails.stateOptedOut",
  unknown: "modules.emails.stateUnknown",
  mailbox_disconnected: "modules.emails.stateMailboxDisconnected",
  sender_address_changed: "modules.emails.stateSenderAddressChanged",
  sender_choice_disabled: "modules.emails.stateSenderChoiceDisabled",
  organization_sender_deleted: "modules.emails.stateOrganizationSenderDeleted",
  organization_sender_forbidden: "modules.emails.stateOrganizationSenderForbidden",
  mail_sending_closed: "modules.emails.stateSendingClosed",
  recipient_not_allowed: "modules.emails.stateRecipientNotAllowed",
  mail_sending_changed: "modules.emails.stateSendingChanged",
  mail_not_permitted: "modules.emails.stateNotPermitted",
} as const;

const stateHelp = {
  mail_sending_closed: "serverErrors.messages.mailSendingClosed",
  recipient_not_allowed: "serverErrors.messages.mailRecipientNotAllowed",
  mail_sending_changed: "serverErrors.messages.mailSendingChangedSince",
  mail_not_permitted: "serverErrors.messages.mailNotPermittedSince",
  stopped: "modules.emails.stateStoppedHelp",
  opted_out: "modules.emails.stateOptedOutHelp",
  unknown: "modules.emails.stateUnknownHelp",
  mailbox_disconnected: "modules.emails.stateMailboxDisconnectedHelp",
  sender_address_changed: "modules.emails.stateSenderAddressChanged",
  sender_choice_disabled: "modules.emails.stateSenderChoiceDisabled",
  organization_sender_deleted: "modules.emails.stateOrganizationSenderDeleted",
  organization_sender_forbidden: "modules.emails.stateOrganizationSenderForbidden",
} as const;

/** The person it is from, and what else its row has to say. */
export function ConversationMarks({ conversation }: { conversation: EmailConversation }) {
  const t = useUiTranslations();
  const { state, owner } = conversation;
  return (
    <>
      {conversation.starred && (
        <Star
          role="img"
          aria-label={t("modules.emails.starred")}
          className="size-4 shrink-0 fill-current text-warning"
        />
      )}
      {conversation.unread && (
        <span className="text-xs text-primary">{t("modules.emails.unread")}</span>
      )}
      {state && (
        <span
          className={`shrink-0 text-xs ${state === "scheduled" || state === "sending" ? "text-text-muted" : "text-danger"}`}
        >
          {t(stateLabels[state])}
        </span>
      )}
      {owner && <span className="truncate text-xs text-text-muted">{owner.name}</span>}
    </>
  );
}

const dataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

type LoadedContent = Awaited<ReturnType<typeof readMessageContent>>;
export type MessageCompose = (
  mode: "reply" | "forward",
  message: EmailMessage,
  body: string,
) => void;

function MessageContent({
  message,
  selected,
  onCompose,
}: {
  message: EmailMessage;
  selected: boolean;
  onCompose?: MessageCompose;
}) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const [content, setContent] = useState<LoadedContent | null>(null);
  const [failure, setFailure] = useState(false);
  const [remote, setRemote] = useState(false);
  const [inline, setInline] = useState<Record<string, string>>({});
  const orgSlug = browserComposeOrg();
  const html = content?.inbound ? content.bodyHtml : undefined;

  useEffect(() => {
    if (!selected || !message.needsContent) return;
    let live = true;
    void readMessageContent(message.id).then(
      (value) => {
        if (live) setContent(value);
      },
      () => {
        if (live) setFailure(true);
      },
    );
    return () => {
      live = false;
    };
  }, [message.id, message.needsContent, selected]);

  useEffect(() => {
    if (!html || !orgSlug) return;
    let live = true;
    const ids = [
      ...new Set([...html.matchAll(/src="cid:(inbound-\d+)"/g)].map((match) => match[1])),
    ];
    void Promise.all(
      ids.map(async (id) => {
        const file = await readFile(
          orgSlug,
          mailAttachmentPath(message.id, `${message.id}:${id}`),
        ).catch(() => null);
        if (!live || !file || !/^image\/(?:png|jpeg|gif)$/.test(file.type)) return [];
        // The reading frame has an origin of its own, which may not open a blob address of this page.
        return [[id, await dataUrl(file)]];
      }),
    ).then((entries) => {
      if (live) setInline(Object.fromEntries(entries.flat()));
    });
    return () => {
      live = false;
    };
  }, [html, message.id, orgSlug]);

  async function download(attachment: EmailMessage["attachments"][number]) {
    if (!orgSlug) return;
    try {
      const blob = await readFile(orgSlug, mailAttachmentPath(message.id, attachment.id));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = attachment.name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setFailure(true);
    }
  }

  const body = content?.body ?? message.body;
  const frame = html
    ?.replace(/src="cid:(inbound-\d+)"/g, (_, id: string) =>
      inline[id] ? `src="${inline[id]}"` : "",
    )
    .replace(/<(img) data-blocked-src="([^"]*)"/g, (_, tag: string, url: string) =>
      remote ? `<${tag} src="${url}" referrerpolicy="no-referrer"` : `<${tag}`,
    );
  return (
    <div className="space-y-4 px-4 pb-4 text-sm">
      <dl className="space-y-1 break-words text-text-muted">
        <div>
          <dt className="inline font-semibold">{t("modules.emails.from")} </dt>
          <dd className="inline">{addressLabel(message.from)}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">{t("modules.emails.to")} </dt>
          <dd className="inline">{message.to.map(addressLabel).join(", ")}</dd>
        </div>
        {message.cc.length > 0 && (
          <div>
            <dt className="inline font-semibold">{t("modules.emails.cc")} </dt>
            <dd className="inline">{message.cc.map(addressLabel).join(", ")}</dd>
          </div>
        )}
        <div>
          <dt className="inline font-semibold">{t("modules.emails.date")} </dt>
          <dd className="inline">
            <time dateTime={message.date}>{formatDateTime(message.date, orgFormat)}</time>
          </dd>
        </div>
      </dl>
      {failure && <p role="alert">{t("modules.emails.actionFailed")}</p>}
      {content?.oversized ? (
        <p>{t("modules.emails.messageOversized")}</p>
      ) : frame ? (
        <>
          {!remote && html?.includes('<img data-blocked-src="') && (
            <Button size="sm" variant="secondary" onPress={() => setRemote(true)}>
              {t("modules.emails.showImages")}
            </Button>
          )}
          <iframe
            className="h-[60vh] min-h-[18rem] w-full border-0"
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            title={t("modules.emails.readingPane")}
            srcDoc={emailFrameDocument(frame, remote)}
          />
        </>
      ) : (
        <p className="whitespace-pre-wrap break-words leading-relaxed">
          {selected && message.needsContent && !content && !failure
            ? t("modules.emails.loadingMessage")
            : body}
        </p>
      )}
      {onCompose && (!message.needsContent || content) && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            onPress={() =>
              onCompose(
                "reply",
                content?.replyTo ? { ...message, replyTo: content.replyTo } : message,
                body,
              )
            }
          >
            {t("modules.emails.reply")}
          </Button>
          <Button size="sm" variant="secondary" onPress={() => onCompose("forward", message, body)}>
            {t("modules.emails.forward")}
          </Button>
        </div>
      )}
      {message.attachments.length > 0 && (
        <section
          aria-label={t("modules.emails.attachments")}
          className="border-t border-border pt-3"
        >
          <h3 className="mb-2 font-semibold">
            {t("modules.emails.attachmentsCount", { count: message.attachments.length })}
          </h3>
          <ul className="space-y-2">
            {message.attachments.map((attachment) => (
              <li
                key={attachment.id}
                className="flex items-center gap-2 break-all rounded-md border border-border p-2"
              >
                <Icons.file aria-hidden className="size-4 shrink-0" />
                {attachment.downloadable ? (
                  <Button size="sm" variant="ghost" onPress={() => void download(attachment)}>
                    {attachment.name}
                  </Button>
                ) : (
                  <span>{attachment.name}</span>
                )}
                {attachment.unavailable && (
                  <span>
                    {t(
                      attachment.tooLarge
                        ? "modules.emails.attachmentTooLarge"
                        : "modules.emails.attachmentUnavailable",
                    )}
                  </span>
                )}
                <span className="text-text-muted">{attachment.sizeLabel}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * One conversation, open. Opening marks the reader's own mail as read; mail that another member
 * shared has none of the actions and is not changed by reading it.
 */
export function ConversationView({
  conversation,
  titleId,
  onChange,
  onCompose,
  actions = httpActions,
}: {
  conversation: EmailConversation;
  titleId?: string;
  onChange?: (id: string, change: ConversationChange) => void;
  actions?: MailActions;
  onCompose?: MessageCompose;
}) {
  const t = useUiTranslations();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"reschedule" | "withdraw" | null>(null);
  const { id, owner, state, messages } = conversation;
  const ids = messages.map((message) => message.id);
  const last = messages.at(-1);

  // Once for each opening: marked as unread again, it stays so while it is on the screen.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (opened.current === id) return;
    opened.current = id;
    if (owner || !conversation.unread) return;
    actions.mark(ids, { unread: false }).then(
      () => onChange?.(id, { unread: false }),
      () => {},
    );
  });

  async function run(work: () => Promise<unknown>, change: ConversationChange) {
    setPending(true);
    setError("");
    try {
      await work();
      onChange?.(id, change);
    } catch (failure) {
      setError(isAppError(failure) ? failure.message : t("modules.emails.actionFailed"));
    } finally {
      setPending(false);
    }
  }
  const mark = (change: { unread?: boolean; starred?: boolean }) =>
    void run(() => actions.mark(ids, change), change);

  const button = { variant: "secondary", size: "sm", isDisabled: pending } as const;
  return (
    <article>
      <h2 id={titleId} className="mb-2 break-words text-xl font-semibold">
        {conversation.subject || t("modules.emails.noSubject")}
      </h2>
      {owner ? (
        <p className="mb-4 text-sm text-text-muted">
          {t(owner.former ? "modules.emails.ownerFormer" : "modules.emails.ownerShared", {
            name: owner.name || t("modules.emails.ownerUnknown"),
          })}
        </p>
      ) : (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Button
            {...button}
            className="gap-1.5"
            aria-pressed={conversation.starred ?? false}
            onPress={() => mark({ starred: !conversation.starred })}
          >
            <Star
              aria-hidden
              className={`size-4 ${conversation.starred ? "fill-current text-warning" : ""}`}
            />
            {t(conversation.starred ? "modules.emails.unstar" : "modules.emails.star")}
          </Button>
          {state ? null : (
            <Button {...button} onPress={() => mark({ unread: !conversation.unread })}>
              {t(conversation.unread ? "modules.emails.markRead" : "modules.emails.markUnread")}
            </Button>
          )}
          {state === "scheduled" ? (
            <Button {...button} onPress={() => setDialog("reschedule")}>
              {t("modules.emails.reschedule")}
            </Button>
          ) : null}
          {state === "scheduled" ||
          state === "failed" ||
          state === "stopped" ||
          state === "mailbox_disconnected" ||
          state === "opted_out" ||
          state === "mail_sending_closed" ||
          state === "recipient_not_allowed" ||
          state === "mail_sending_changed" ||
          state === "mail_not_permitted" ||
          state === "sender_address_changed" ||
          state === "sender_choice_disabled" ||
          state === "organization_sender_deleted" ||
          state === "organization_sender_forbidden" ? (
            <Button {...button} onPress={() => setDialog("withdraw")}>
              {t(
                state === "scheduled"
                  ? "modules.emails.cancelSchedule"
                  : "modules.emails.moveToDrafts",
              )}
            </Button>
          ) : null}
          <Button
            {...button}
            aria-pressed={conversation.shared ?? false}
            onPress={() =>
              void run(() => actions.share(ids, !conversation.shared), {
                shared: !conversation.shared,
              })
            }
          >
            {t(conversation.shared ? "modules.emails.unshare" : "modules.emails.share")}
          </Button>
        </div>
      )}
      {conversation.shared ? (
        <p className="mb-4 text-sm text-text-muted">{t("modules.emails.sharedNote")}</p>
      ) : null}
      {state && Object.hasOwn(stateHelp, state) && (
        <p role="note" className="mb-4 text-sm text-danger">
          {t(stateHelp[state as keyof typeof stateHelp])}
        </p>
      )}
      {error ? (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="space-y-3">
        {messages.map((message, index) => (
          <div key={message.id} className="rounded-md border border-border">
            <ConversationMessage
              message={message}
              expanded={index === messages.length - 1}
              onCompose={!owner && !state ? onCompose : undefined}
            />
          </div>
        ))}
      </div>
      {dialog === "reschedule" && last ? (
        <ScheduleDialog
          title={t("modules.emails.rescheduleTitle")}
          confirmLabel={t("modules.emails.reschedule")}
          at={last.date}
          onClose={() => setDialog(null)}
          onSchedule={async (at) => {
            await actions.reschedule(last.id, at);
            setDialog(null);
            onChange?.(id, "moved");
          }}
        />
      ) : null}
      {dialog === "withdraw" && last ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDialog(null)}
          title={t("modules.emails.withdrawTitle")}
          message={t("modules.emails.withdrawMessage")}
          confirmLabel={t("modules.emails.moveToDrafts")}
          cancelLabel={t("modules.emails.keepScheduled")}
          onConfirm={async () => {
            setDialog(null);
            await run(async () => {
              await actions.withdraw(last.id);
              draftsChanged();
            }, "moved");
          }}
        />
      ) : null}
    </article>
  );
}

function ConversationMessage({
  message,
  expanded,
  onCompose,
}: {
  message: EmailMessage;
  expanded: boolean;
  onCompose?: MessageCompose;
}) {
  const format = useFormat();
  const [selected, setSelected] = useState(expanded);
  return (
    <Disclosure
      label={`${message.from.name || message.from.address} · ${formatDateTime(message.date, format)}`}
      isExpanded={selected}
      onExpandedChange={setSelected}
    >
      <MessageContent message={message} selected={selected} onCompose={onCompose} />
    </Disclosure>
  );
}
