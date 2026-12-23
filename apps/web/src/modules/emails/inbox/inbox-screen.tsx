"use client";

import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { DraftList, useDrafts } from "../compose/draft-list";
import { RecordCompose } from "../compose/record-compose";
import {
  type EmailAddress,
  type EmailFolder,
  type EmailMessage,
  type EmailSendState,
  emailFolders,
  type InboxViewModel,
  resolveInboxSelection,
} from "./view-model";

function addressLabel(person: EmailAddress) {
  return `${person.name} <${person.address}>`;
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

export function InboxScreen({
  model,
  folderParam,
  messageParam,
  onNavigate,
  loadState,
  more,
  onLoadMore,
}: {
  model: InboxViewModel;
  loadState?: "loading" | "error" | "denied";
  folderParam: string | null;
  messageParam: string | null;
  onNavigate: (folder: EmailFolder, messageId?: string) => void;
  /** What became of the last request for older messages. */
  more?: "loading" | "error";
  onLoadMore?: () => void;
}) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const [deniedDismissed, setDeniedDismissed] = useState(false);
  /** The open compose window: a new message or a stored draft. */
  const [compose, setCompose] = useState<{ draftId?: string } | null>(null);
  const [sent, setSent] = useState(false);
  const drafts = useDrafts();

  const { folder, conversations, selected } = resolveInboxSelection(
    model,
    folderParam,
    messageParam,
  );
  if (loadState === "denied")
    return (
      <TopAlignedModal
        isOpen={!deniedDismissed}
        aria-labelledby="inbox-denied-title"
        panelStyle={{ width: "min(780px,95vw)" }}
        onOpenChange={(open) => {
          if (!open) setDeniedDismissed(true);
        }}
      >
        <div className="p-8 space-y-6">
          <h2 id="inbox-denied-title" className="flex items-center gap-3 text-xl font-semibold">
            <Icons.error className="size-7 text-danger" aria-hidden />
            {t("modules.emails.permissionDenied")}
          </h2>
          <p>{t("modules.emails.permissionDescription")}</p>
          <div className="flex justify-end">
            <Button variant="secondary" onPress={() => setDeniedDismissed(true)}>
              {t("modules.emails.ok")}
            </Button>
          </div>
        </div>
      </TopAlignedModal>
    );
  const folderName = (id: string) => {
    switch (id) {
      case "inbox":
        return t("modules.emails.folderInbox");
      case "sent":
        return t("modules.emails.folderSent");
      case "drafts":
        return t("modules.emails.folderDrafts");
      case "scheduled":
        return t("modules.emails.folderScheduled");
      case "trash":
        return t("modules.emails.folderTrash");
      default:
        return id;
    }
  };

  const sendState = (state: EmailSendState) => {
    switch (state) {
      case "scheduled":
        return t("modules.emails.stateScheduled");
      case "sending":
        return t("modules.emails.stateSending");
      case "failed":
        return t("modules.emails.stateFailed");
      case "stopped":
        return t("modules.emails.stateStopped");
      case "unknown":
        return t("modules.emails.stateUnknown");
    }
  };

  const currentFolderDef = emailFolders.find((item) => item.id === folder);
  const folderLabel = currentFolderDef ? folderName(currentFolderDef.id) : folder;

  return (
    <div className="m-3 overflow-x-auto rounded-md border border-border bg-surface text-text">
      <div className="flex items-center justify-between border-b border-border p-3">
        <Button
          variant="primary"
          onPress={() => {
            setSent(false);
            setCompose({});
          }}
        >
          {t("modules.emails.compose")}
        </Button>
        {sent && <p role="status">{t("modules.emails.sendSuccess")}</p>}
      </div>
      {compose && (
        <RecordCompose
          draftId={compose.draftId}
          onClose={() => setCompose(null)}
          onSent={() => setSent(true)}
        />
      )}
      <div className="flex min-h-96 min-w-0 flex-col lg:flex-row">
        <nav
          aria-label={t("modules.emails.emailFolders")}
          className="shrink-0 border-b border-border p-3 lg:w-44 lg:border-r lg:border-b-0"
        >
          <h1 className="mb-4 px-2 text-xl font-semibold">{t("modules.emails.emailsHeading")}</h1>
          <ul className="space-y-1">
            {emailFolders.map((item) => {
              const label = folderName(item.id);
              const count =
                item.id === "drafts"
                  ? drafts.rows.length
                  : ((item.id === folder ? model.total : undefined) ??
                    model.conversations.filter((conversation) => conversation.folder === item.id)
                      .length);
              return (
                <li key={item.id}>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${label} ${count}`}
                    aria-current={folder === item.id ? "page" : undefined}
                    onPress={() => onNavigate(item.id)}
                    className={`w-full justify-between gap-3 ${folder === item.id ? "bg-primary-subtle! text-text!" : ""}`}
                  >
                    <span>{label}</span>
                    <span>{count}</span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </nav>
        <section
          aria-label={t("modules.emails.messageList")}
          className="min-w-0 border-b border-border lg:w-80 lg:shrink-0 lg:border-r lg:border-b-0"
        >
          <h2 className="border-b border-border p-4 text-lg font-semibold">{folderLabel}</h2>
          {folder === "drafts" ? (
            <DraftList
              state={drafts}
              emptyText={t("modules.emails.emptyFolder", { folder: folderLabel })}
              onOpen={(draftId) => {
                setSent(false);
                setCompose({ draftId });
              }}
            />
          ) : loadState ? (
            <div role={loadState === "error" ? "alert" : "status"}>
              <EmptyState
                title={
                  loadState === "loading"
                    ? t("modules.emails.loadingEmails")
                    : t("modules.emails.unableToLoad")
                }
              />
            </div>
          ) : !model.connected ? (
            <EmptyState
              title={t("modules.emails.noMailboxConnected")}
              description={t("modules.emails.noMailboxDesc")}
            />
          ) : conversations.length === 0 ? (
            <EmptyState title={t("modules.emails.emptyFolder", { folder: folderLabel })} />
          ) : (
            <>
              <ul aria-label={t("modules.emails.messagesIn", { folder: folderLabel })}>
                {conversations.map((conversation) => {
                  const latest = conversation.messages.at(-1);
                  if (!latest) return null;
                  return (
                    <li key={conversation.id} className="border-b border-row-separator">
                      <Button
                        variant="ghost"
                        size="compact"
                        aria-pressed={selected?.id === conversation.id}
                        onPress={() => onNavigate(folder, conversation.id)}
                        className={`w-full flex-col items-stretch whitespace-normal! rounded-none p-4 text-left ${selected?.id === conversation.id ? "bg-primary-subtle!" : ""} ${conversation.unread ? "font-semibold" : "font-normal!"}`}
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className="truncate">
                            {latest.from.name || latest.from.address}
                          </span>
                          {conversation.unread && (
                            <span className="text-xs text-primary">
                              {t("modules.emails.unread")}
                            </span>
                          )}
                          {conversation.state && (
                            <span
                              className={`shrink-0 text-xs ${["failed", "stopped", "unknown"].includes(conversation.state) ? "text-danger" : "text-text-muted"}`}
                            >
                              {sendState(conversation.state)}
                            </span>
                          )}
                        </span>
                        <span className="block truncate">{conversation.subject}</span>
                        <span className="block truncate font-normal text-sm text-text-muted">
                          {conversation.snippet}
                        </span>
                        <span className="mt-2 flex items-center justify-between gap-2 font-normal text-xs text-text-muted">
                          <time dateTime={latest.date}>
                            {formatDateTime(latest.date, orgFormat)}
                          </time>
                          {conversation.messages.some(
                            (message) => message.attachments.length > 0,
                          ) && (
                            <span role="img" aria-label={t("modules.emails.hasAttachments")}>
                              <Icons.file aria-hidden className="size-4" />
                            </span>
                          )}
                        </span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
              {model.next && (
                <div className="p-3 text-center">
                  <Button
                    variant="secondary"
                    size="sm"
                    isDisabled={more === "loading"}
                    onPress={onLoadMore}
                  >
                    {t("modules.emails.loadMore")}
                  </Button>
                  {more === "error" && (
                    <p role="alert" className="mt-2 text-sm text-danger">
                      {t("modules.emails.unableToLoad")}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </section>
        <section aria-label={t("modules.emails.readingPane")} className="min-w-0 flex-1 p-4">
          {!loadState && selected ? (
            <article key={selected.id}>
              <h2 className="mb-4 break-words text-xl font-semibold">{selected.subject}</h2>
              {(selected.state === "unknown" || selected.state === "stopped") && (
                <p role="note" className="mb-4 text-sm text-danger">
                  {t(
                    selected.state === "stopped"
                      ? "modules.emails.stateStoppedHelp"
                      : "modules.emails.stateUnknownHelp",
                  )}
                </p>
              )}
              <div className="space-y-3">
                {selected.messages.map((message, index) => (
                  <div key={message.id} className="rounded-md border border-border">
                    <Disclosure
                      label={`${message.from.name} · ${formatDateTime(message.date, orgFormat)}`}
                      defaultExpanded={index === selected.messages.length - 1}
                    >
                      <MessageContent message={message} />
                    </Disclosure>
                  </div>
                ))}
              </div>
            </article>
          ) : (
            <EmptyState
              title={t("modules.emails.selectMessage")}
              description={t("modules.emails.selectMessageDesc")}
            />
          )}
        </section>
      </div>
    </div>
  );
}
