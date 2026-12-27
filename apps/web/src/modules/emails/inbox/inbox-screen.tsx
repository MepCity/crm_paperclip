"use client";

import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { MailboxSettingsLink } from "@/modules/email-settings/mailbox-settings-link";
import { DraftList, useDrafts } from "../compose/draft-list";
import { browserComposeOrg } from "../compose/http-port";
import { RecordCompose } from "../compose/record-compose";
import {
  type ConversationChange,
  ConversationMarks,
  ConversationView,
  type MailActions,
} from "../conversation-view";
import { seedMessageCompose, useMessageCompose } from "../message-compose";
import {
  type EmailFolder,
  emailFolders,
  type InboxViewModel,
  resolveInboxSelection,
} from "./view-model";

export function InboxScreen({
  model,
  folderParam,
  messageParam,
  onNavigate,
  loadState,
  more,
  onLoadMore,
  onChange,
  onSent,
  onRefresh,
  actions,
}: {
  model: InboxViewModel;
  loadState?: "loading" | "error" | "denied";
  folderParam: string | null;
  messageParam: string | null;
  onNavigate: (folder: EmailFolder, messageId?: string) => void;
  /** What became of the last request for older messages. */
  more?: "loading" | "error";
  onLoadMore?: () => void;
  onChange?: (id: string, change: ConversationChange) => void;
  /** A message was sent or planned from here. */
  onSent?: () => void;
  onRefresh?: () => void;
  actions?: MailActions;
}) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const [deniedDismissed, setDeniedDismissed] = useState(false);
  /** The open compose window: a new message or a stored draft. */
  const { compose, openCompose, closeCompose } = useMessageCompose();
  const [sent, setSent] = useState("");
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
        animateEntry={false}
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

  const currentFolderDef = emailFolders.find((item) => item.id === folder);
  const folderLabel = currentFolderDef ? folderName(currentFolderDef.id) : folder;

  return (
    <div className="m-3 overflow-x-auto rounded-md border border-border bg-surface text-text">
      <div className="flex items-center justify-between border-b border-border p-3">
        <Button
          variant="primary"
          onPress={() => {
            setSent("");
            openCompose({});
          }}
        >
          {t("modules.emails.compose")}
        </Button>
        {sent && <p role="status">{sent}</p>}
        {onRefresh && (
          <Button variant="secondary" onPress={onRefresh} isDisabled={Boolean(loadState)}>
            {t("modules.emails.refresh")}
          </Button>
        )}
      </div>
      {model.accessEnded && (
        <p className="px-3 pt-3 text-sm text-text-muted">
          {t("modules.emails.accessEnded")} <MailboxSettingsLink orgSlug={browserComposeOrg()} />
        </p>
      )}
      {model.sync && (
        <p role="status" className="px-3 pt-3 text-sm text-text-muted">
          {model.sync.lastAt
            ? t("modules.emails.lastSynced", { time: formatDateTime(model.sync.lastAt, orgFormat) })
            : t("modules.emails.fetching")}
        </p>
      )}
      {compose && (
        <RecordCompose
          key={compose.key}
          {...compose.seed}
          onClose={closeCompose}
          onSent={({ scheduledAt }) => {
            setSent(
              scheduledAt
                ? t("modules.emails.scheduledFor", { time: formatDateTime(scheduledAt, orgFormat) })
                : t("modules.emails.sendSuccess"),
            );
            onSent?.();
          }}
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
              const loaded = model.conversations.filter(
                (conversation) => conversation.folder === item.id,
              ).length;
              // The model usually holds the open folder only: no number is better than a false 0.
              const count =
                item.id === "drafts"
                  ? drafts.rows.length
                  : item.id === folder
                    ? (model.total ?? loaded)
                    : loaded || undefined;
              return (
                <li key={item.id}>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={count === undefined ? label : `${label} ${count}`}
                    aria-current={folder === item.id ? "page" : undefined}
                    onPress={() => onNavigate(item.id)}
                    className={`w-full justify-between gap-3 ${folder === item.id ? "bg-primary-subtle! text-text!" : ""}`}
                  >
                    <span>{label}</span>
                    {count !== undefined && <span>{count}</span>}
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
                setSent("");
                openCompose({ draftId });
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
          ) : !model.connected && conversations.length === 0 ? (
            <EmptyState
              title={t("modules.emails.noMailboxConnected")}
              description={t("modules.emails.noMailboxDesc")}
              action={<MailboxSettingsLink orgSlug={browserComposeOrg()} />}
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
                          <ConversationMarks conversation={conversation} />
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
            <ConversationView
              key={selected.id}
              conversation={selected}
              onChange={onChange}
              actions={actions}
              onCompose={async (mode, message, body) => {
                setSent("");
                try {
                  openCompose(
                    await seedMessageCompose(
                      mode,
                      message,
                      body,
                      selected.subject,
                      t("modules.emails.quotedFrom", {
                        sender: message.from.name || message.from.address,
                        time: formatDateTime(message.date, orgFormat),
                      }),
                      selected.replySenderId,
                    ),
                  );
                } catch {
                  setSent(t("modules.emails.actionFailed"));
                }
              }}
            />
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
