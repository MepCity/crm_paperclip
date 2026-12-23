"use client";

import {
  HOME_QUEUE_VIEW,
  MAX_QUEUES,
  queueBasis,
  queueKey,
  type WorkQueuePreferences,
  type WorkQueueView,
  type WorkQueueViewInput,
} from "@crm/core/work-queues/types";
import { useRouter } from "next/navigation";
import { type Ref, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { isQueueHidden, queueRows, shownSections } from "./layout";
import { QueueDialog } from "./queue-dialog";
import { QueueRow, useQueueLabel } from "./queue-row";
import {
  CustomizeQueuesDialog,
  ManageQueueViewsDialog,
  QueueViewDialog,
} from "./queue-view-dialogs";

const PATH = "/crm/v2.2/work_queues";
const NEW_VIEW = "new-view";
const MANAGE_VIEWS = "manage-views";

export type QueueCounts = Readonly<Record<string, number | null | undefined>>;

const samePlace = (view: WorkQueueView) => `${PATH}/${encodeURIComponent(view.id)}`;

/** Keeps the last opened view and queue for the next visit, from any browser. */
export function rememberQueue(orgSlug: string, currentView: string, currentQueue: string): void {
  apiFetch(orgSlug, `${PATH}/preferences`, {
    method: "PUT",
    body: { currentView, currentQueue },
  }).catch(() => {
    // The address already holds the choice; only the next visit would miss it.
  });
}

/**
 * Counts of the queues people made, read apart from the page as the reference does, so that a slow
 * count never holds back the opened queue. Choosing a queue refreshes only its own count.
 */
export function useMadeCounts(
  orgSlug: string,
  view: WorkQueueView,
  hidden: readonly string[],
  opened: { id: string; count: number | null } | undefined,
  refreshes: number,
): QueueCounts {
  const [counts, setCounts] = useState<QueueCounts>({});
  const signature = JSON.stringify(
    queueRows(view).flatMap(({ made }) =>
      made && !isQueueHidden(hidden, view.id, made.id) ? [[made.id, queueBasis(made)]] : [],
    ),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `refreshes` asks again on purpose
  useEffect(() => {
    if (signature === "[]") return;
    const leaving = new AbortController();
    apiFetch(orgSlug, `${PATH}/${encodeURIComponent(view.id)}/counts`, {
      signal: leaving.signal,
      background: true,
    })
      .then((answer) => {
        if (!leaving.signal.aborted)
          setCounts((known) => ({ ...known, ...(answer as { data: QueueCounts }).data }));
      })
      .catch(() => {
        // The badges stay without a number; the queues themselves still open.
      });
    return () => leaving.abort();
  }, [orgSlug, view.id, signature, refreshes]);
  return opened ? { ...counts, [opened.id]: opened.count } : counts;
}

type Open =
  | { kind: "queue"; module?: string }
  | { kind: "customize" }
  | { kind: "manage" }
  | { kind: "view"; view?: WorkQueueView };

/** The "My Workqueue" part of the rail: the chosen queue view, its queues and their windows. */
export function MyQueues({
  orgSlug,
  view,
  views,
  preferences,
  ownerNames,
  counts,
  selected,
  selectedRef,
  onSelect,
  onOpenView,
  onNotice,
}: {
  orgSlug: string;
  view: WorkQueueView;
  views: readonly WorkQueueView[];
  preferences: Pick<WorkQueuePreferences, "hiddenViews" | "hiddenQueues" | "layout">;
  ownerNames: Readonly<Record<string, string>>;
  counts: QueueCounts;
  selected: string;
  selectedRef?: Ref<HTMLButtonElement>;
  onSelect: (id: string) => void;
  /** Opens a queue view, on the named queue or its first one. */
  onOpenView: (view: string, queue?: string) => void;
  onNotice: (text: string | null) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const label = useQueueLabel();
  const router = useRouter();
  const [open, setOpen] = useState<Open | null>(null);
  const nameOf = (item: WorkQueueView) =>
    item.id === HOME_QUEUE_VIEW ? t("modules.workqueue.myWorkqueue") : item.name;
  const name = nameOf(view);
  const hidden = (id: string) => isQueueHidden(preferences.hiddenQueues, view.id, id);
  const rows = queueRows(view);
  const sections = shownSections(
    rows.filter((row) => !hidden(row.id)),
    preferences.layout,
  );
  const offered = views.filter(
    (item) =>
      item.id === view.id ||
      item.id === HOME_QUEUE_VIEW ||
      !preferences.hiddenViews.includes(item.id),
  );

  async function store(target: WorkQueueView | null, change: Partial<WorkQueueViewInput>) {
    const { name, sharing, queues, revision } = target ?? {};
    const answer = (await apiFetch(orgSlug, target ? samePlace(target) : PATH, {
      method: target ? "PUT" : "POST",
      body: { name, sharing, queues, ...change, ...(target ? { revision } : {}) },
    })) as { data: { view: WorkQueueView; narrower: string[] } };
    const { view: saved, narrower } = answer.data;
    onNotice(
      narrower.length
        ? t("modules.workqueue.queues.narrower", { names: narrower.join(", ") })
        : null,
    );
    return saved;
  }
  async function prefer(change: Partial<WorkQueuePreferences>) {
    await apiFetch(orgSlug, `${PATH}/preferences`, { method: "PUT", body: change });
  }
  const done = () => {
    setOpen(null);
    router.refresh();
  };
  const addQueue = (module?: string) => {
    if (rows.filter((row) => row.made).length >= MAX_QUEUES)
      onNotice(t("modules.workqueue.queues.errors.limit", { max: MAX_QUEUES }));
    else setOpen({ kind: "queue", ...(module ? { module } : {}) });
  };
  const owner = ownerNames[view.createdBy];

  return (
    <>
      <div className="workqueue-divider mt-5 flex items-center justify-between">
        <div className="flex min-w-0 items-center">
          <h2 className="truncate font-semibold" title={name}>
            {name}
          </h2>
          <MenuTrigger>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("modules.workqueue.queues.currentView", { name })}
            >
              <Icons.chevronDown aria-hidden className="size-3" />
            </Button>
            <Menu
              aria-label={t("modules.workqueue.queues.views")}
              placement="bottom start"
              onAction={(key) => {
                if (key === NEW_VIEW) setOpen({ kind: "view" });
                else if (key === MANAGE_VIEWS) setOpen({ kind: "manage" });
                else onOpenView(String(key));
              }}
            >
              {[
                ...offered.map((item) => ({ id: item.id, text: nameOf(item) })),
                { id: NEW_VIEW, text: t("modules.workqueue.queues.newView") },
                { id: MANAGE_VIEWS, text: t("modules.workqueue.queues.manageViews") },
              ].map(({ id, text }) => (
                <MenuItem
                  key={id}
                  id={id}
                  textValue={text}
                  {...(id === NEW_VIEW ? { className: "border-t border-border" } : {})}
                  {...(id === view.id ? { "aria-current": "true" as const } : {})}
                >
                  <span className="flex items-center gap-2">
                    {id === view.id && <Icons.check className="size-4 shrink-0" aria-hidden />}
                    <span className="truncate">{text}</span>
                  </span>
                </MenuItem>
              ))}
            </Menu>
          </MenuTrigger>
        </div>
        <div className="flex shrink-0">
          <Button
            variant="ghost"
            aria-label={t("modules.workqueue.customizeQueue")}
            size="sm"
            onPress={() => setOpen({ kind: "customize" })}
          >
            <Icons.settings aria-hidden className="size-4" />
          </Button>
          {view.editable ? (
            <Button
              variant="ghost"
              aria-label={t("modules.workqueue.queues.addQueue")}
              size="sm"
              onPress={() => addQueue()}
            >
              <Icons.plus aria-hidden className="size-4" />
            </Button>
          ) : null}
        </div>
      </div>
      {!view.editable && owner ? (
        <p className="text-sm text-text-muted">
          {t("modules.workqueue.queues.sharedBy", { name: owner })}
        </p>
      ) : null}
      {sections.length === 0 ? (
        <p className="py-2 text-sm text-text-muted">
          {t(
            rows.length
              ? "modules.workqueue.queues.allHidden"
              : "modules.workqueue.queues.noQueues",
          )}
        </p>
      ) : null}
      {sections.map((section) => {
        const sectionName = display.getModulePlural(section.module);
        return (
          <section key={section.module} className="mt-4">
            {section.module ? (
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{sectionName}</h3>
                {view.editable ? (
                  <Button
                    variant="ghost"
                    aria-label={t("modules.workqueue.addSectionQueue", { section: sectionName })}
                    size="sm"
                    onPress={() => addQueue(section.module)}
                  >
                    <Icons.plus aria-hidden className="size-4" />
                  </Button>
                ) : null}
              </div>
            ) : null}
            {section.rows.map((row) => (
              <QueueRow
                key={row.id}
                label={label(row)}
                module={row.module}
                count={counts[row.id]}
                selected={selected === row.id}
                buttonRef={selectedRef}
                onSelect={() => onSelect(row.id)}
              />
            ))}
          </section>
        );
      })}

      {open?.kind === "queue" ? (
        <QueueDialog
          {...(open.module ? { module: open.module } : {})}
          existing={rows.map((row) => row.entry)}
          onClose={() => setOpen(null)}
          onSave={async (queues) => {
            await store(view, { queues: [...rows.map((row) => row.entry), ...queues] });
            setOpen(null);
            onOpenView(view.id, queues[0]?.id);
          }}
        />
      ) : null}
      {open?.kind === "customize" ? (
        <CustomizeQueuesDialog
          view={view}
          name={name}
          hidden={rows.filter((row) => hidden(row.id)).map((row) => row.id)}
          layout={preferences.layout}
          onClose={() => setOpen(null)}
          onSave={async ({ hidden: ids, queues, layout }) => {
            if (queues) await store(view, { queues });
            const others = preferences.hiddenQueues.filter(
              (key) => !key.startsWith(queueKey(view.id, "")),
            );
            await prefer({
              hiddenQueues: [...others, ...ids.map((id) => queueKey(view.id, id))],
              ...(layout ? { layout } : {}),
            });
            const removed = queues && rows.some((row) => row.id === selected && row.made);
            if (removed && !queues.some((entry) => "id" in entry && entry.id === selected)) {
              setOpen(null);
              onOpenView(view.id, "tasks");
            } else done();
          }}
        />
      ) : null}
      {open?.kind === "manage" ? (
        <ManageQueueViewsDialog
          views={views}
          nameOf={nameOf}
          hiddenViews={preferences.hiddenViews}
          ownerNames={ownerNames}
          onOrder={async (viewOrder) => {
            await prefer({ viewOrder });
            router.refresh();
          }}
          onHidden={async (hiddenViews) => {
            await prefer({ hiddenViews });
            if (hiddenViews.includes(view.id)) onOpenView(HOME_QUEUE_VIEW, "tasks");
            else router.refresh();
          }}
          onNew={() => setOpen({ kind: "view" })}
          onEdit={(item) => setOpen({ kind: "view", view: item })}
          onDelete={async (item) => {
            await apiFetch(orgSlug, samePlace(item), { method: "DELETE" });
            if (item.id === view.id) onOpenView(HOME_QUEUE_VIEW, "tasks");
            else router.refresh();
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === "view" ? (
        <QueueViewDialog
          {...(open.view ? { view: open.view } : {})}
          onClose={() => setOpen(null)}
          onSave={async (value) => {
            const saved = await store(open.view ?? null, {
              ...(open.view ? {} : { queues: [] }),
              ...value,
            });
            if (open.view) done();
            else {
              setOpen(null);
              onOpenView(saved.id);
            }
          }}
        />
      ) : null}
    </>
  );
}
