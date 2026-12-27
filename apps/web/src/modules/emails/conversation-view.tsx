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
  markMessages,
  rescheduleMessage,
  shareMessages,
  withdrawMessage,
} from "@/lib/mail/http-port";
import { draftsChanged } from "./compose/drafts-port";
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
          className={`shrink-0 text-xs ${["failed", "stopped", "opted_out", "unknown", "mailbox_disconnected"].includes(state) ? "text-danger" : "text-text-muted"}`}
        >
          {t(
            state === "scheduled"
              ? "modules.emails.stateScheduled"
              : state === "sending"
                ? "modules.emails.stateSending"
                : state === "failed"
                  ? "modules.emails.stateFailed"
                  : state === "stopped"
                    ? "modules.emails.stateStopped"
                    : state === "opted_out"
                      ? "modules.emails.stateOptedOut"
                      : state === "mailbox_disconnected"
                        ? "modules.emails.stateMailboxDisconnected"
                        : "modules.emails.stateUnknown",
          )}
        </span>
      )}
      {owner && <span className="truncate text-xs text-text-muted">{owner.name}</span>}
    </>
  );
}

function MessageContent({ message }: { message: EmailMessage }) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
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
      <p className="whitespace-pre-wrap break-words leading-relaxed">{message.body}</p>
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
                <span>{attachment.name}</span>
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
  actions = httpActions,
}: {
  conversation: EmailConversation;
  titleId?: string;
  onChange?: (id: string, change: ConversationChange) => void;
  actions?: MailActions;
}) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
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
          state === "opted_out" ? (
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
      {(state === "unknown" ||
        state === "stopped" ||
        state === "opted_out" ||
        state === "mailbox_disconnected") && (
        <p role="note" className="mb-4 text-sm text-danger">
          {t(
            state === "stopped"
              ? "modules.emails.stateStoppedHelp"
              : state === "opted_out"
                ? "modules.emails.stateOptedOutHelp"
                : state === "mailbox_disconnected"
                  ? "modules.emails.stateMailboxDisconnectedHelp"
                  : "modules.emails.stateUnknownHelp",
          )}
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
            <Disclosure
              label={`${message.from.name || message.from.address} · ${formatDateTime(message.date, orgFormat)}`}
              defaultExpanded={index === messages.length - 1}
            >
              <MessageContent message={message} />
            </Disclosure>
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
