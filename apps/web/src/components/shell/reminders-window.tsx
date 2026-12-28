"use client";

import { formatDate, zonedDay } from "@crm/core/format";
import type { NotificationItem, NotificationPage } from "@crm/core/notifications";
import {
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";

const DUE = "/crm/v2.2/notifications?kind=activity_reminder&unread=true&limit=50";
const POLL_MS = 30_000;

export interface RemindersControls {
  open: () => void;
  close: () => void;
}

/** The footer toggle and the current user's due activity reminders, grouped by day. */
export function RemindersWindow({
  orgSlug,
  userId,
  ref,
}: {
  orgSlug: string;
  userId: string;
  ref?: Ref<RemindersControls>;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const adapter = useMetadataDisplayAdapter();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [choice, setChoice] = useState<"auto" | "open" | "closed">("auto");
  const [motion, setMotion] = useState(false);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const loading = useRef(0);
  const fetching = useRef(false);
  const id = useId();
  const sessionKey = `crm:reminders:closed:${orgSlug}:${userId}`;
  const open = choice === "open" || (choice === "auto" && items.length > 0);

  const load = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    const request = ++loading.current;
    try {
      const page = (await apiFetch(orgSlug, DUE, { background: true })) as NotificationPage | null;
      if (request === loading.current) {
        setItems(page?.items ?? []);
        setLoadState("ready");
      }
    } catch {
      // After a first answer the window keeps what it showed; the next poll tries again.
      if (request === loading.current)
        setLoadState((state) => (state === "ready" ? state : "error"));
    } finally {
      if (request === loading.current) fetching.current = false;
    }
  }, [orgSlug]);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(sessionKey)) setChoice("closed");
    } catch {
      // The toggle still works if browser storage is unavailable.
    }
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      ++loading.current;
      fetching.current = false;
      clearInterval(timer);
    };
  }, [load, sessionKey]);

  function show() {
    setMotion(true);
    setChoice("open");
    try {
      sessionStorage.removeItem(sessionKey);
    } catch {
      // The choice is still kept while the shell is mounted.
    }
    void load();
  }

  function close(restoreFocus = false) {
    setChoice("closed");
    if (!open) return;
    setMotion(true);
    try {
      sessionStorage.setItem(sessionKey, "1");
    } catch {
      // The choice is still kept while the shell is mounted.
    }
    if (restoreFocus) trigger.current?.focus();
  }

  useImperativeHandle(ref, () => ({ open: show, close: () => close() }));

  async function dismiss(targets: readonly NotificationItem[]) {
    setFailed(false);
    setBusy(true);
    const done = new Set<string>();
    await Promise.all(
      targets.map(async (item) => {
        try {
          await apiFetch(orgSlug, `/crm/v2.2/notifications/${item.id}/actions/read`, {
            method: "POST",
          });
          done.add(item.id);
        } catch {
          setFailed(true);
        }
      }),
    );
    ++loading.current;
    fetching.current = false;
    setItems((current) => current.filter((entry) => !done.has(entry.id)));
    setPicked((current) => new Set([...current].filter((id) => !done.has(id))));
    setBusy(false);
    // More may be due than the window holds at once.
    if (targets.length > 1) void load();
  }

  const chosen = items.filter((item) => picked.has(item.id));
  const groups: { day: string; items: NotificationItem[] }[] = [];
  for (const item of items) {
    const day = zonedDay(new Date(item.createdAt), format.timeZone);
    const group = groups.at(-1);
    if (group?.day === day) group.items.push(item);
    else groups.push({ day, items: [item] });
  }

  const dayHeading = new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const badge = items.length > 33 ? "33+" : items.length;
  const countKnown = loadState === "ready" || items.length > 0;

  return (
    <>
      <span className="contents" title={t("shell.reminders")}>
        <Button
          ref={trigger}
          variant="icon"
          size="compact"
          className="shell-reminders-toggle"
          aria-label={t("shell.reminders")}
          aria-controls={id}
          aria-expanded={open}
          aria-describedby={!open && items.length > 0 ? `${id}-badge` : undefined}
          onPress={() => (open ? close(true) : show())}
          onKeyDown={(event) => {
            if (open && event.key === "Escape") close(true);
          }}
        >
          <Icons.alarmClock aria-hidden />
          {!open && items.length > 0 && (
            <span id={`${id}-badge`} className="shell-reminders-badge">
              <span aria-hidden>{badge}</span>
              <span className="sr-only">
                {t("shell.remindersWindow.dueCount", { count: items.length })}
              </span>
            </span>
          )}
        </Button>
      </span>
      <div className="shell-reminders-viewport">
        <section
          id={id}
          aria-label={t("shell.remindersWindow.title")}
          aria-hidden={!open}
          inert={!open}
          data-open={open || undefined}
          data-motion={motion || undefined}
          data-testid="reminders-window"
          data-page-chrome=""
          className="shell-reminders-window flex flex-col bg-surface"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.stopPropagation();
            close(true);
          }}
        >
          <header className="shell-reminders-header flex shrink-0 items-center gap-2 px-3">
            <Icons.alarmClock aria-hidden className="size-(--size-utility-tool-icon)" />
            <h2 className="text-md font-semibold">{t("shell.remindersWindow.title")}</h2>
            <span
              data-testid="reminders-count"
              aria-hidden={!countKnown || undefined}
              className={`shell-reminders-count rounded-full px-2 text-sm font-semibold ${countKnown ? "" : "invisible"}`}
            >
              {items.length}
            </span>
            <button
              type="button"
              className="ml-auto flex size-7 cursor-pointer items-center justify-center rounded hover:bg-surface/20"
              aria-label={t("shell.remindersWindow.minimise")}
              aria-controls={id}
              onClick={() => close(true)}
            >
              <Icons.minus aria-hidden className="size-4" />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-auto">
            {failed && (
              <p role="alert" className="px-3 py-2 text-sm text-danger">
                {t("shell.remindersWindow.dismissFailed")}
              </p>
            )}
            {loadState === "error" && (
              <p role="alert" className="px-3 py-2 text-sm text-danger">
                {t("recordUi.detail.loadRecordsFailed")}
              </p>
            )}
            {loadState === "loading" && (
              <p role="status" className="px-3 py-4 text-md text-text-muted">
                {t("records.utilities.loading")}
              </p>
            )}
            {loadState === "ready" && items.length === 0 && (
              <p className="px-3 py-4 text-md text-text-muted">
                {t("shell.remindersWindow.empty")}
              </p>
            )}
            {groups.map((group) => {
              const parts = dayHeading.formatToParts(new Date(`${group.day}T00:00:00Z`));
              const month = parts.find(({ type }) => type === "month")?.value;
              const day = parts.find(({ type }) => type === "day")?.value;
              return (
                <div key={group.day}>
                  <h3 className="shell-reminders-day flex items-center gap-2 px-3 py-1 text-sm font-semibold text-text-muted">
                    {t("shell.remindersWindow.dayHeading", {
                      month: month?.toLocaleUpperCase(language) ?? "",
                      day: day ?? "",
                    })}
                  </h3>
                  <ul>
                    {group.items.map((item) => {
                      const { recordModule, recordId, title, startsAt } = item.subject;
                      const module = typeof recordModule === "string" ? recordModule : "";
                      const name =
                        typeof title === "string" && title
                          ? title
                          : t("feeds.bellReminderNoTitle", { actor: "", title: "" });
                      const date = typeof startsAt === "string" ? startsAt : item.createdAt;
                      const dateLabel = formatDate(
                        date,
                        language === "tr" ? { ...format, datePattern: "dd.MM.yyyy" } : format,
                      );
                      return (
                        <li key={item.id} className="group flex items-start gap-2 px-3 py-2">
                          <Checkbox
                            label={t("shell.remindersWindow.selectNamed", { title: name })}
                            hideLabel
                            isSelected={picked.has(item.id)}
                            onChange={(on) =>
                              setPicked((current) => {
                                const next = new Set(current);
                                if (on) next.add(item.id);
                                else next.delete(item.id);
                                return next;
                              })
                            }
                          />
                          <div className="min-w-0 flex-1">
                            {module && typeof recordId === "string" ? (
                              <Link
                                href={moduleRecordPath(orgSlug, module, recordId)}
                                variant="body"
                                className="block wrap-anywhere font-semibold text-primary hover:underline"
                              >
                                {name}
                              </Link>
                            ) : (
                              <span className="block wrap-anywhere font-semibold">{name}</span>
                            )}
                            <span className="block text-sm text-text-muted">
                              {module
                                ? t("shell.remindersWindow.rowDetails", {
                                    module: adapter.getModuleSingular(module),
                                    date: dateLabel,
                                  })
                                : dateLabel}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            className="shrink-0 cursor-pointer rounded px-2 py-1 text-sm text-primary opacity-0 hover:bg-surface-hover focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 disabled:opacity-50"
                            aria-label={t("shell.remindersWindow.dismissNamed", { title: name })}
                            onClick={() => void dismiss([item])}
                          >
                            {t("shell.remindersWindow.dismiss")}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
          {chosen.length > 0 && (
            <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-1">
              <Checkbox
                label={t("shell.remindersWindow.selectAll")}
                isSelected={chosen.length === items.length}
                isIndeterminate={chosen.length < items.length}
                onChange={(all) => setPicked(new Set(all ? items.map((item) => item.id) : []))}
              />
              <button
                type="button"
                disabled={busy}
                className="ml-auto cursor-pointer rounded px-2 py-1 text-sm font-semibold text-primary hover:bg-surface-hover disabled:opacity-50"
                onClick={() => void dismiss(chosen)}
              >
                {t("shell.remindersWindow.dismissSelected", { count: chosen.length })}
              </button>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
