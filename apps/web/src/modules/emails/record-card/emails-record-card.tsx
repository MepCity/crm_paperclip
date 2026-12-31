"use client";

import { formatDateTime } from "@crm/core/format";
import { useEffect, useId, useState } from "react";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icons } from "@/components/ui/icon";
import { resolveLaterModule } from "@/components/ui/later-module";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordLabel } from "@/i18n/record-labels";
import { useModulePermission } from "@/lib/access/permissions";
import { useFormat } from "@/lib/format-context";
import { usePrintContent, usePrintLoad } from "@/lib/records/print-content";
import type { RelatedListControlDefinition } from "@/modules/types";
import { DraftList, useDrafts } from "../compose/draft-list";
import { RecordCompose } from "../compose/record-compose";
import { ConversationMarks, ConversationView } from "../conversation-view";
import { seedMessageCompose, useMessageCompose } from "../message-compose";
import { EMAIL_CARD_TABS } from "./fixtures";
import type { EmailsRecordCardProps, EmailTabKey } from "./types";
import { loadRecordEmails, useRecordEmails } from "./use-record-emails";

function renderSubtabRowEndControl(ctrl: RelatedListControlDefinition, label: string) {
  const laterMod = resolveLaterModule(ctrl.moduleKey);
  if (ctrl.type === "select") {
    return (
      <Button
        key={ctrl.id}
        variant="recordSelector"
        size="cardSelector"
        laterModule={laterMod}
        onPress={ctrl.onAction}
      >
        <span>{label}</span>
        <Icons.chevronDown aria-hidden className="size-3 text-(--color-form-caret)" />
      </Button>
    );
  }
  return (
    <Button
      key={ctrl.id}
      variant="relatedAction"
      size="relatedAction"
      laterModule={laterMod}
      onPress={ctrl.onAction}
    >
      <span data-related-action-label>{label}</span>
    </Button>
  );
}

/** Mounted with its tab only: a record page does not ask for drafts nobody is looking at. */
function RecordDrafts({
  module,
  recordId,
  emptyText,
  onOpen,
}: {
  module?: string;
  recordId?: string;
  emptyText: string;
  onOpen: (id: string) => void;
}) {
  const state = useDrafts(module, recordId);
  usePrintLoad(state.status);
  return <DraftList state={state} emptyText={emptyText} onOpen={onOpen} />;
}

export function EmailsRecordCard({
  parentModule,
  recordId,
  targetId = "related-list-emails",
  subtabRowEndControl,
  initialTab = "mails",
  onTabChange,
  recipient,
  load,
  loader,
}: EmailsRecordCardProps) {
  const t = useUiTranslations();
  const recordLabel = useRecordLabel();
  const orgFormat = useFormat();
  const canSend = useModulePermission(parentModule, "sendEmail");
  /** The open compose window: a new message or a stored draft. */
  const { compose, openCompose, closeCompose } = useMessageCompose();
  const [sent, setSent] = useState("");
  const [activeTab, setActiveTab] = useState<EmailTabKey>(initialTab);

  const emails = useRecordEmails(
    loader ?? load ?? loadRecordEmails,
    parentModule,
    recordId,
    activeTab === "drafts" ? null : activeTab,
  );
  const { status, conversations, next, more, loadMore } = emails;
  useReportRelatedCount(
    activeTab === "mails" && status === "ready" ? conversations.length + (next ? 1 : 0) : undefined,
    activeTab === "mails" && status === "error",
  );
  const printing = usePrintContent();
  // On paper there is no button for the older messages.
  const following = printing && status === "ready" && Boolean(next) && more === undefined;
  useEffect(() => {
    if (following) void loadMore();
  });
  usePrintLoad(more === "error" ? "error" : following || more === "loading" ? "loading" : status);
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = conversations.find((conversation) => conversation.id === openId);
  const titleId = useId();

  function handleTabSelect(tabId: EmailTabKey) {
    setActiveTab(tabId);
    onTabChange?.(tabId);
  }

  return (
    <section
      id={targetId}
      aria-label={t("metadata.relatedLists.emails")}
      data-related-card="emails"
      className="detail-card border border-panel-border"
    >
      <div className="flex items-center justify-between min-h-(--size-list-header-height) py-2 border-b border-panel-border">
        <div className="flex items-center gap-3">
          <h3 className="text-md font-bold text-text-strong">
            {t("metadata.relatedLists.emails")}
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {canSend ? (
            <Button
              variant="relatedAction"
              size="relatedAction"
              aria-label={t("modules.emails.composeEmail")}
              onPress={() => {
                setSent("");
                openCompose({});
              }}
            >
              <span data-related-action-label>{t("modules.emails.composeEmail")}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {compose && (
        <RecordCompose
          key={compose.key}
          {...compose.seed}
          recipient={compose.seed.recipient === undefined ? recipient : compose.seed.recipient}
          record={parentModule && recordId ? { module: parentModule, id: recordId } : undefined}
          onClose={closeCompose}
          onSent={({ scheduledAt }) => {
            setSent(
              scheduledAt
                ? t("modules.emails.scheduledFor", { time: formatDateTime(scheduledAt, orgFormat) })
                : t("modules.emails.sendSuccess"),
            );
            void emails.reload();
          }}
        />
      )}
      {sent && <p role="status">{sent}</p>}
      {opened && (
        <TopAlignedModal
          isOpen
          aria-labelledby={titleId}
          panelStyle={{ width: "min(760px,95vw)" }}
          onOpenChange={(open) => !open && setOpenId(null)}
        >
          <div className="space-y-4 p-6 text-text">
            <ConversationView
              conversation={opened}
              titleId={titleId}
              onChange={emails.change}
              onCompose={
                canSend
                  ? async (mode, message, body) => {
                      setSent("");
                      try {
                        const seed = await seedMessageCompose(
                          mode,
                          message,
                          body,
                          opened.subject,
                          t("modules.emails.quotedFrom", {
                            sender: message.from.name || message.from.address,
                            time: formatDateTime(message.date, orgFormat),
                          }),
                          opened.replySenderId,
                        );
                        setOpenId(null);
                        openCompose(seed);
                      } catch {
                        setSent(t("modules.emails.actionFailed"));
                      }
                    }
                  : undefined
              }
            />
            <div className="flex justify-end">
              <Button variant="secondary" onPress={() => setOpenId(null)}>
                {t("common.actions.close")}
              </Button>
            </div>
          </div>
        </TopAlignedModal>
      )}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 border-b border-panel-border pt-2">
          <div role="tablist" aria-label={t("modules.emails.emailFolders")} className="flex gap-4">
            {EMAIL_CARD_TABS.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  id={tab.id}
                  aria-selected={isSelected}
                  onClick={() => handleTabSelect(tab.id)}
                  className={`pb-2 text-md transition-colors ${
                    isSelected
                      ? "border-b-2 border-primary text-primary font-semibold"
                      : "text-text-muted hover:text-text font-normal"
                  }`}
                >
                  {t(
                    tab.id === "mails"
                      ? "modules.emails.mails"
                      : tab.id === "drafts"
                        ? "modules.emails.folderDrafts"
                        : "modules.emails.recordScheduled",
                  )}
                </button>
              );
            })}
          </div>
          {subtabRowEndControl ? (
            <div className="pb-2 shrink-0">
              {renderSubtabRowEndControl(
                subtabRowEndControl,
                recordLabel(subtabRowEndControl.label),
              )}
            </div>
          ) : null}
        </div>

        {activeTab === "drafts" ? (
          <RecordDrafts
            module={parentModule}
            recordId={recordId}
            emptyText={t("modules.emails.noRecords")}
            onOpen={(draftId) => {
              setSent("");
              openCompose({ draftId });
            }}
          />
        ) : status === "loading" ? (
          <div role="status">
            <EmptyState title={t("modules.emails.loadingEmails")} />
          </div>
        ) : status === "error" ? (
          <div role="alert">
            <EmptyState title={t("modules.emails.unableToLoad")} />
          </div>
        ) : conversations.length === 0 ? (
          <div data-part="empty" className="py-8 text-center text-md text-text-empty">
            {t("modules.emails.noRecords")}
          </div>
        ) : (
          <>
            <ul
              aria-label={t("modules.emails.recordList")}
              className="divide-y divide-panel-border"
            >
              {conversations.map((conversation) => {
                const latest = conversation.messages.at(-1);
                const sender = latest ? latest.from.name || latest.from.address : "";
                const dateLabel = latest?.date ? formatDateTime(latest.date, orgFormat) : "";

                return (
                  <li key={conversation.id} data-email-conversation={conversation.id}>
                    <button
                      type="button"
                      onClick={() => setOpenId(conversation.id)}
                      className={`w-full flex flex-col items-stretch text-left p-3 hover:bg-surface-hover transition-colors ${
                        conversation.unread ? "font-semibold" : "font-normal"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="truncate text-sm text-text-strong">{sender}</span>
                        <div className="flex items-center gap-2 shrink-0 font-normal">
                          <ConversationMarks conversation={conversation} />
                          {latest?.date ? (
                            <time dateTime={latest.date} className="text-xs text-text-muted">
                              {dateLabel}
                            </time>
                          ) : null}
                        </div>
                      </div>
                      <span className="block truncate text-sm text-text">
                        {conversation.subject || t("modules.emails.noSubject")}
                      </span>
                      <span className="block truncate font-normal text-xs text-text-muted">
                        {conversation.snippet}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {emails.next && !printing ? (
              <div className="p-3 text-center">
                {emails.more === "error" ? (
                  <p role="alert" className="mb-2 text-sm text-danger">
                    {t("modules.emails.unableToLoad")}
                  </p>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  isPending={emails.more === "loading"}
                  onPress={() => void emails.loadMore()}
                >
                  {t("modules.emails.loadMore")}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
