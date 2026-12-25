"use client";

import { formatDate, formatDateTime, zonedDay } from "@crm/core/format";
import type { NotificationItem, NotificationPage } from "@crm/core/notifications";
import { useCallback, useEffect, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";

const DUE = "/crm/v2.2/notifications?kind=activity_reminder&unread=true&limit=50";
const POLL_MS = 30_000;

/**
 * The reminders window (DAVRANISLAR §2): due activity reminders in the bottom-right corner,
 * newest first and grouped by day. It reads the stored notifications; dismissing marks only the
 * chosen ones read, so they stay away after a reload while the others come back. Several rows can
 * be ticked and dismissed together, and the list narrowed to one module. Minimising keeps
 * the window. `openRequest` changes when the footer Reminders button asks for it.
 */
export function RemindersWindow({
  orgSlug,
  openRequest,
}: {
  orgSlug: string;
  openRequest: number;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const adapter = useMetadataDisplayAdapter();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [minimised, setMinimised] = useState(false);
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moduleFilter, setModuleFilter] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = (await apiFetch(orgSlug, DUE, { background: true })) as NotificationPage | null;
      setItems(page?.items ?? []);
    } catch {
      // The window keeps what it showed; the next poll tries again.
    }
  }, [orgSlug]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (openRequest === 0) return;
    setAsked(true);
    setMinimised(false);
    void load();
  }, [openRequest, load]);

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
    setItems((current) => current.filter((entry) => !done.has(entry.id)));
    setBusy(false);
    // More may be due than the window holds at once.
    if (targets.length > 1) void load();
  }

  if (items.length === 0 && !asked) return null;

  const moduleOf = (item: NotificationItem) =>
    typeof item.subject.recordModule === "string" ? item.subject.recordModule : "";
  const modules = [...new Set(items.map(moduleOf).filter(Boolean))];
  // A module whose last reminder went stops narrowing the list.
  const filter = modules.includes(moduleFilter) ? moduleFilter : "";
  const shown = filter ? items.filter((item) => moduleOf(item) === filter) : items;
  // Only what is on screen is acted on: a ticked row the filter hides stays.
  const chosen = shown.filter((item) => picked.has(item.id));

  const groups: { day: string; items: NotificationItem[] }[] = [];
  for (const item of shown) {
    const day = zonedDay(new Date(item.createdAt), format.timeZone);
    const group = groups.at(-1);
    if (group?.day === day) group.items.push(item);
    else groups.push({ day, items: [item] });
  }

  return (
    <section
      aria-label={t("shell.remindersWindow.title")}
      data-testid="reminders-window"
      data-page-chrome=""
      // Minimised it lies in the utility strip: above it, it would cover the buttons of page footers.
      className={`fixed z-50 [body:has([data-sticky-notes])_&]:z-[32] flex max-w-[calc(100vw-2rem)] flex-col overflow-hidden ${
        minimised
          ? "right-56 bottom-0"
          : "right-4 bottom-[calc(var(--size-utility-strip-height)+0.5rem)] w-96 rounded-md border border-border bg-surface shadow-lg"
      }`}
    >
      <header
        className={`flex items-center gap-2 bg-danger px-3 text-danger-text ${minimised ? "h-(--size-utility-strip-height)" : "h-10"}`}
      >
        <Icons.clock aria-hidden className="size-4" />
        <h2 className="text-md font-semibold">{t("shell.remindersWindow.title")}</h2>
        <span
          data-testid="reminders-count"
          className="rounded-full bg-surface/20 px-2 text-sm font-semibold"
        >
          {items.length}
        </span>
        <button
          type="button"
          className="ml-auto flex size-7 cursor-pointer items-center justify-center rounded hover:bg-surface/20"
          aria-label={
            minimised ? t("shell.remindersWindow.expand") : t("shell.remindersWindow.minimise")
          }
          aria-expanded={!minimised}
          onClick={() => setMinimised((value) => !value)}
        >
          {minimised ? (
            <Icons.chevronUp aria-hidden className="size-4" />
          ) : (
            <Icons.minus aria-hidden className="size-4" />
          )}
        </button>
        {items.length === 0 ? (
          <button
            type="button"
            className="flex size-7 cursor-pointer items-center justify-center rounded hover:bg-surface/20"
            aria-label={t("shell.remindersWindow.close")}
            onClick={() => setAsked(false)}
          >
            <Icons.close aria-hidden className="size-4" />
          </button>
        ) : null}
      </header>
      {minimised ? null : (
        <div className="max-h-80 overflow-auto">
          {failed ? (
            <p role="alert" className="px-3 py-2 text-sm text-danger">
              {t("shell.remindersWindow.dismissFailed")}
            </p>
          ) : null}
          {items.length === 0 ? (
            <p className="px-3 py-4 text-md text-text-muted">{t("shell.remindersWindow.empty")}</p>
          ) : null}
          {items.length > 0 ? (
            <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-surface px-3 py-1">
              <Checkbox
                label={t("shell.remindersWindow.selectAll")}
                hideLabel
                isSelected={shown.length > 0 && chosen.length === shown.length}
                isIndeterminate={chosen.length > 0 && chosen.length < shown.length}
                onChange={(all) => setPicked(new Set(all ? shown.map((item) => item.id) : []))}
              />
              <select
                className="rounded border border-border bg-surface px-1 py-1 text-sm"
                aria-label={t("shell.remindersWindow.moduleFilter")}
                value={filter}
                onChange={(event) => setModuleFilter(event.target.value)}
              >
                <option value="">{t("shell.remindersWindow.allModules")}</option>
                {modules.map((module) => (
                  <option key={module} value={module}>
                    {adapter.getModulePlural(module)}
                  </option>
                ))}
              </select>
              {chosen.length > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  className="ml-auto cursor-pointer rounded px-2 py-1 text-sm font-semibold text-primary hover:bg-surface-hover disabled:opacity-50"
                  onClick={() => void dismiss(chosen)}
                >
                  {t("shell.remindersWindow.dismissSelected", { count: chosen.length })}
                </button>
              ) : null}
            </div>
          ) : null}
          {groups.map((group) => (
            <div key={group.day}>
              <h3 className="bg-surface-secondary px-3 py-1 text-sm font-semibold text-text-muted">
                {formatDate(group.day, format)}
              </h3>
              <ul>
                {group.items.map((item) => {
                  const { recordModule, recordId, title, startsAt } = item.subject;
                  const module = typeof recordModule === "string" ? recordModule : "";
                  const name =
                    typeof title === "string" && title
                      ? title
                      : t("feeds.bellReminderNoTitle", { actor: "", title: "" });
                  return (
                    <li
                      key={item.id}
                      className="group flex items-start gap-2 border-t border-border px-3 py-2"
                    >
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
                            className="block truncate font-semibold text-primary hover:underline"
                          >
                            {name}
                          </Link>
                        ) : (
                          <span className="block truncate font-semibold">{name}</span>
                        )}
                        <span className="block text-sm text-text-muted">
                          {module ? adapter.getModuleSingular(module) : null}
                          {typeof startsAt === "string"
                            ? ` · ${
                                /^\d{4}-\d{2}-\d{2}$/.test(startsAt)
                                  ? formatDate(startsAt, format)
                                  : formatDateTime(startsAt, format)
                              }`
                            : null}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="shrink-0 cursor-pointer rounded px-2 py-1 text-sm text-primary opacity-0 hover:bg-surface-hover focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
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
          ))}
        </div>
      )}
    </section>
  );
}
