"use client";

import { formatDate, formatDateTime, formatNumber } from "@crm/core/format";
import type { NotificationItem, NotificationPage } from "@crm/core/notifications";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { moduleListDefaultPath, moduleRecordPath } from "@/lib/crm-paths";
import { announceNotification } from "@/lib/display/events";
import { useFormat } from "@/lib/format-context";
import { createDocumentMergePort, saveFrom } from "@/modules/document-merges/port";
import { SignalChoices } from "@/modules/signals/signal-choices";
import { SignalContent, SignalLinks, signalName } from "@/modules/signals/signal-content";
import { askStickyNotes } from "@/modules/sticky-notes/events";
import { usePanelOpening } from "./panel-opening";

const BASE = "/crm/v2.2/notifications";
const POLL_MS = 30_000;

const KIND_KEYS = {
  mention: "feeds.bellMention",
  post_comment: "feeds.bellComment",
  post_like: "feeds.bellLike",
  followed_update: "feeds.bellFollowedUpdate",
  webform_submission: "feeds.bellWebformSubmission",
  journey_notification: "feeds.bellJourney",
  activity_reminder: "feeds.bellReminder",
  task_assigned: "feeds.bellTaskAssigned",
  approval_assigned: "feeds.bellApprovalAssigned",
  review_assigned: "feeds.bellReviewAssigned",
  deal_registration: "feeds.bellRegistration",
  incentive_approval: "feeds.bellIncentiveApproval",
  sticky_note: "feeds.bellStickyNote",
  record_shared: "feeds.bellRecordShared",
  webform_ab_test: "feeds.bellWebformAbTest",
} as const;

/** Decisions name their outcome; the subject carries `approved` or `rejected`. */
const DECIDED_KEYS = {
  approval_decided: {
    approved: "feeds.bellApprovalApproved",
    rejected: "feeds.bellApprovalRejected",
  },
  review_decided: {
    approved: "feeds.bellReviewApproved",
    rejected: "feeds.bellReviewRejected",
  },
} as const;

function decidedKey(item: NotificationItem) {
  if (item.kind === "data_backup")
    return item.subject.outcome === "failed" ? "feeds.bellBackupFailed" : "feeds.bellBackupReady";
  if (item.kind === "document_merge")
    return item.subject.outcome === "failed" ? "feeds.bellMergeFailed" : "feeds.bellMergeReady";
  if (item.kind !== "approval_decided" && item.kind !== "review_decided") return null;
  return DECIDED_KEYS[item.kind][item.subject.outcome === "rejected" ? "rejected" : "approved"];
}

/** Kinds whose text quotes the subject, when the subject has nothing to quote. */
const UNTITLED_KEYS: Partial<
  Record<string, "feeds.bellJourneyNoTitle" | "feeds.bellReminderNoTitle">
> = {
  journey_notification: "feeds.bellJourneyNoTitle",
  activity_reminder: "feeds.bellReminderNoTitle",
};

function targetHref(orgSlug: string, item: NotificationItem): string | null {
  if (item.signal)
    return moduleRecordPath(orgSlug, item.signal.record.module, item.signal.record.id);
  const { recordModule, recordId } = item.subject;
  if (typeof recordModule === "string" && typeof recordId === "string")
    return moduleRecordPath(orgSlug, recordModule, recordId);
  if (item.kind === "data_backup") return `/crm/${orgSlug}/settings/data-backup`;
  if (item.kind === "api_usage_threshold") return `/crm/${orgSlug}/settings/api`;
  if (item.kind === "document_merge" && typeof item.subject.mergeModule === "string")
    return moduleListDefaultPath(orgSlug, item.subject.mergeModule);
  if (item.kind === "incentive_approval")
    return `/crm/${orgSlug}/${item.subject.partners ? "partner-commissions" : "incentives"}?tab=approvals`;
  if (item.kind === "webform_ab_test" && typeof item.subject.testId === "string")
    return `/crm/${orgSlug}/settings/webforms/ab-tests/${item.subject.testId}`;
  if (item.subject.postId) return `/crm/${orgSlug}/tab/Feeds`;
  return null;
}

/** The singular name; a module of the organization is not in the messages, so it stays unnamed. */
const moduleName = (t: ReturnType<typeof useUiTranslations>, module: unknown) =>
  typeof module === "string" && Object.hasOwn(english.metadata.modules, module)
    ? t(`metadata.modules.${module}.singular` as MessageKey)
    : "none";

const TABS = ["all", "signals"] as const;

/** Top-bar bell: unseen badge polled every 30 s while the tab is visible; list opens in a popover. */
export function NotificationBell({ orgSlug }: { orgSlug: string }) {
  const panelOpening = usePanelOpening();
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const [unseen, setUnseen] = useState(0);
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>("all");
  const [shown, setShown] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  /** Which question is the newest one; an answer to an older one is dropped. */
  const asked = useRef(0);

  /** The count of the last answer; null until the first one, which announces nothing. */
  const known = useRef<number | null>(null);

  const refreshCount = useCallback(async () => {
    try {
      const r = (await apiFetch(orgSlug, `${BASE}/unseen_count`, { background: true })) as {
        count: number;
      };
      if (known.current !== null && r.count > known.current) announceNotification();
      known.current = r.count;
      setUnseen(r.count);
    } catch {}
  }, [orgSlug]);

  useEffect(() => {
    void refreshCount();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refreshCount();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refreshCount]);

  async function load(view: (typeof TABS)[number], cursor?: string) {
    asked.current += 1;
    const question = asked.current;
    setFailed(false);
    const query = new URLSearchParams({
      ...(view === "signals" ? { kind: "signal" } : {}),
      ...(cursor ? { cursor } : {}),
    }).toString();
    try {
      const page = (await apiFetch(orgSlug, query ? `${BASE}?${query}` : BASE)) as NotificationPage;
      if (question !== asked.current) return;
      setItems((known) => [...(cursor ? (known ?? []) : []), ...page.items]);
      setNext(page.nextCursor ?? null);
      if (page.items.some((i) => !i.seenAt)) {
        await apiFetch(orgSlug, `${BASE}/actions/seen`, {
          method: "POST",
          body: { ids: page.items.filter((i) => !i.seenAt).map((i) => i.id) },
        });
      }
      await refreshCount();
    } catch {
      if (question === asked.current) setFailed(true);
    }
  }

  function onOpenChange(open: boolean) {
    if (open) panelOpening();
    setShown(open);
    setChoosing(false);
    if (open) void load(tab);
  }

  async function open(item: NotificationItem) {
    const href = targetHref(orgSlug, item);
    try {
      await apiFetch(orgSlug, `${BASE}/${item.id}/actions/read`, { method: "POST" });
    } catch {}
    setItems(
      (list) =>
        list?.map((i) => (i.id === item.id ? { ...i, readAt: i.readAt ?? "read" } : i)) ?? null,
    );
    if (item.kind === "document_merge" && item.subject.outcome === "ready") {
      const merges = createDocumentMergePort(orgSlug);
      const id = String(item.subject.mergeId);
      try {
        await merges.get(id);
        saveFrom(merges.fileUrl(id));
      } catch {
        toast({ variant: "danger", title: t("serverErrors.messages.mergeGone") });
      }
      return;
    }
    if (item.kind === "sticky_note") {
      setShown(false);
      askStickyNotes({ action: "open", id: String(item.subject.noteId) });
      return;
    }
    // The panel would cover the page it leads to.
    if (href) {
      setShown(false);
      router.push(href);
    }
  }

  return (
    <PopoverTrigger isOpen={shown} onOpenChange={onOpenChange}>
      <Button
        variant="icon"
        size="compact"
        aria-label={t("shell.notifications")}
        className="relative size-(--size-topbar-control-pitch)"
      >
        <Icons.bell className="size-(--size-topbar-icon)" aria-hidden />
        {unseen > 0 ? (
          <span
            data-testid="notification-badge"
            className="absolute right-0 top-0 flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-xs text-danger-text"
          >
            {unseen > 99 ? "99+" : unseen}
          </span>
        ) : null}
      </Button>
      <Popover title={t("shell.notifications")} placement="bottom end" contentClassName="w-80">
        <div className="mb-2 flex items-center gap-1 border-b border-border">
          {TABS.map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={!choosing && tab === one}
              className={`border-b-2 px-3 py-1 text-md ${!choosing && tab === one ? "border-primary font-semibold text-text" : "border-transparent text-text-muted"}`}
              onClick={() => {
                setChoosing(false);
                setTab(one);
                setItems(null);
                void load(one);
              }}
            >
              {t(`signals.${one}`)}
            </button>
          ))}
          <Button
            variant="icon"
            size="compact"
            className="ml-auto"
            aria-label={t("signals.choices")}
            aria-pressed={choosing}
            onPress={() => setChoosing(!choosing)}
          >
            <Icons.settings className="size-4" aria-hidden />
          </Button>
        </div>
        {choosing ? (
          <SignalChoices orgSlug={orgSlug} onDone={() => setChoosing(false)} />
        ) : failed ? (
          <p className="text-md text-text-muted">{t("feeds.bellError")}</p>
        ) : items === null ? null : items.length === 0 && !next ? (
          <p className="text-md text-text-muted">
            {t(tab === "signals" ? "signals.none" : "feeds.bellEmpty")}
          </p>
        ) : (
          <ul className="flex max-h-96 flex-col overflow-auto">
            {items.map((item) => {
              const known = item.kind in KIND_KEYS;
              const href = targetHref(orgSlug, item);
              const kind = item.kind as keyof typeof KIND_KEYS;
              const title = item.subject[kind === "journey_notification" ? "message" : "title"];
              const key = known
                ? kind === "incentive_approval" && item.subject.partners
                  ? "feeds.bellPartnerCommission"
                  : title
                    ? KIND_KEYS[kind]
                    : (UNTITLED_KEYS[kind] ?? KIND_KEYS[kind])
                : decidedKey(item);
              const startsAt = item.subject.startsAt;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => void open(item)}
                    className={`w-full rounded-md px-2 py-2 text-left text-md hover:bg-surface-hover ${item.readAt ? "text-text-muted" : "font-semibold text-text"}`}
                  >
                    {item.signal
                      ? signalName(t, item.signal.source, item.signal.custom)
                      : item.kind === "api_usage_threshold"
                        ? t("feeds.bellApiUsageThreshold", {
                            percent: formatNumber(Number(item.subject.percent), format),
                            used: formatNumber(Number(item.subject.used), format),
                            limit: formatNumber(Number(item.subject.limit), format),
                          })
                        : key
                          ? t(key, {
                              actor: item.actor?.name ?? "",
                              title: typeof title === "string" ? title : "",
                              count: Number(item.subject.count ?? 1),
                              module: moduleName(t, item.subject.recordModule),
                            })
                          : item.kind === "workflow_rule"
                            ? String(item.subject.message ?? "")
                            : item.kind}
                    {item.signal ? <SignalContent orgSlug={orgSlug} signal={item.signal} /> : null}
                    {item.kind === "workflow_rule" ? (
                      <span className="block text-sm font-normal text-text-muted">
                        {t("feeds.bellWorkflowRule", {
                          rule: String(item.subject.ruleName ?? ""),
                          record: String(item.subject.recordName ?? ""),
                        })}
                      </span>
                    ) : null}
                    {typeof startsAt === "string" ? (
                      <span className="block text-sm font-normal text-text-muted">
                        {/^\d{4}-\d{2}-\d{2}$/.test(startsAt)
                          ? formatDate(startsAt, format)
                          : formatDateTime(startsAt, format)}
                      </span>
                    ) : null}
                    {item.subject.emailNotSent === true ? (
                      <span className="block text-sm font-normal text-text-muted">
                        {t(
                          item.subject.emailReason === "mail_sending_closed"
                            ? "feeds.bellEmailClosed"
                            : item.subject.emailReason === "recipient_not_allowed"
                              ? "feeds.bellEmailTestOnly"
                              : item.subject.emailReason === "mail_sending_changed"
                                ? "feeds.bellEmailChanged"
                                : item.subject.emailReason === "not_allowed" ||
                                    item.subject.emailReason === "mail_not_permitted"
                                  ? "feeds.bellEmailNotAllowed"
                                  : "feeds.bellEmailNotSent",
                        )}
                      </span>
                    ) : null}
                    {href || item.kind === "sticky_note" ? null : (
                      <span className="block text-sm font-normal text-text-muted">
                        {t("feeds.bellUnavailable")}
                      </span>
                    )}
                  </button>
                  {item.signal?.actions.length ? (
                    <div className="px-2 pb-2">
                      <SignalLinks signal={item.signal} />
                    </div>
                  ) : null}
                </li>
              );
            })}
            {next ? (
              <li className="p-2">
                <Button variant="ghost" size="sm" onPress={() => void load(tab, next)}>
                  {t("signals.more")}
                </Button>
              </li>
            ) : null}
          </ul>
        )}
      </Popover>
    </PopoverTrigger>
  );
}
