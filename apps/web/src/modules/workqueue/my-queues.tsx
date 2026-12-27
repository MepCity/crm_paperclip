"use client";

import {
  HOME_QUEUE_VIEW,
  MAX_QUEUES,
  queueBasis,
  queueKey,
  type WorkQueueEntry,
  type WorkQueuePreferences,
  type WorkQueueView,
  type WorkQueueViewInput,
} from "@crm/core/work-queues/types";
import { GripVertical } from "lucide-react";
import { useRouter } from "next/navigation";
import { type DragEvent, type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { usePreference } from "@/lib/preferences";
import { dropped, isQueueHidden, type QueueRowData, queueRows, shownSections } from "./layout";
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

type RailDrag = { kind: "section"; module: string } | { kind: "queue"; module: string; id: string };

function parseQueueOrder(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function applyOrder(rows: readonly QueueRowData[], order: readonly string[]): QueueRowData[] {
  if (!order.length) return [...rows];
  const place = (id: string) => {
    const index = order.indexOf(id);
    return index < 0 ? order.length : index;
  };
  return [...rows].sort((a, b) => place(a.id) - place(b.id));
}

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
  const [localQueues, setLocalQueues] = useState<readonly WorkQueueEntry[] | null>(null);
  const [localRevision, setLocalRevision] = useState(view.revision);
  const revisionRef = useRef(view.revision);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [storedPersonalOrder, setStoredPersonalOrder] = usePreference(
    `workqueue-order:${view.id}`,
    "",
  );
  const [drag, setDrag] = useState<RailDrag | null>(null);
  const sectionsContainerRef = useRef<HTMLDivElement>(null);
  const focusHandleRef = useRef<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset optimistic order when the server sends a new view or queue list
  useEffect(() => {
    setLocalQueues(null);
    setLocalRevision(view.revision);
    revisionRef.current = view.revision;
  }, [view.id, view.revision, view.queues]);

  useLayoutEffect(() => {
    const target = focusHandleRef.current;
    if (!target) return;
    focusHandleRef.current = null;
    for (const element of sectionsContainerRef.current?.querySelectorAll<HTMLElement>(
      "[data-reorder-handle]",
    ) ?? []) {
      if (element.dataset.reorderHandle === target) {
        element.focus();
        break;
      }
    }
  });

  const currentView: WorkQueueView =
    localQueues === null ? view : { ...view, queues: localQueues, revision: localRevision };
  const nameOf = (item: WorkQueueView) =>
    item.id === HOME_QUEUE_VIEW ? t("modules.workqueue.myWorkqueue") : item.name;
  const name = nameOf(currentView);
  const hidden = (id: string) => isQueueHidden(preferences.hiddenQueues, currentView.id, id);
  const baseRows = queueRows(currentView);
  const rows = currentView.editable
    ? baseRows
    : applyOrder(baseRows, parseQueueOrder(storedPersonalOrder));
  const sections = shownSections(
    rows.filter((row) => !hidden(row.id)),
    preferences.layout,
  );
  const offered = views.filter(
    (item) =>
      item.id === currentView.id ||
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
  function commitOrder(nextRows: readonly QueueRowData[]) {
    if (!currentView.editable) {
      setStoredPersonalOrder(JSON.stringify(nextRows.map((row) => row.id)));
      return;
    }
    const nextEntries = nextRows.map((row) => row.entry);
    setLocalQueues(nextEntries);
    saveChainRef.current = saveChainRef.current.then(async () => {
      try {
        const saved = await store(
          { ...currentView, revision: revisionRef.current },
          { queues: nextEntries },
        );
        revisionRef.current = saved.revision;
        setLocalRevision(saved.revision);
      } catch {
        // Keep the visual order if offline; reload or next save syncs with server.
      }
    });
  }
  function reorderSection(fromModule: string, toModule: string) {
    if (fromModule === toModule || preferences.layout !== "category") return;
    const allSections = shownSections(rows, "category");
    const fromIndex = allSections.findIndex((item) => item.module === fromModule);
    const toIndex = allSections.findIndex((item) => item.module === toModule);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    commitOrder(dropped(allSections, fromIndex, toIndex).flatMap((item) => item.rows));
  }
  function reorderQueue(sectionModule: string, fromId: string, toId: string) {
    if (fromId === toId) return;
    const allSections = shownSections(rows, preferences.layout);
    const nextSections = allSections.map((item) => {
      if (item.module !== sectionModule) return item;
      const fromIndex = item.rows.findIndex((row) => row.id === fromId);
      const toIndex = item.rows.findIndex((row) => row.id === toId);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return item;
      return { ...item, rows: dropped(item.rows, fromIndex, toIndex) };
    });
    commitOrder(nextSections.flatMap((item) => item.rows));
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
  const owner = ownerNames[currentView.createdBy];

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
      <div ref={sectionsContainerRef}>
        {sections.map((section, sectionIndex) => {
          const sectionName = display.getModulePlural(section.module);
          const canReorderSection =
            preferences.layout === "category" && Boolean(section.module) && sections.length > 1;
          const canReorderQueue = section.rows.length > 1;
          const sectionDragging = drag?.kind === "section" && drag.module === section.module;
          const sectionDragProps = canReorderSection
            ? {
                draggable: true,
                onDragStart: (event: DragEvent) => {
                  event.stopPropagation();
                  event.dataTransfer.effectAllowed = "move";
                  setDrag({ kind: "section", module: section.module });
                },
                onDragEnd: () => setDrag(null),
                onDragOver: (event: DragEvent) => {
                  if (drag?.kind === "section") event.preventDefault();
                },
                onDrop: (event: DragEvent) => {
                  if (drag?.kind !== "section") return;
                  event.preventDefault();
                  event.stopPropagation();
                  reorderSection(drag.module, section.module);
                  setDrag(null);
                },
              }
            : {};
          return (
            <section
              key={section.module}
              aria-label={section.module ? sectionName : undefined}
              className="workqueue-section mt-4"
              data-dragging={sectionDragging ? "true" : undefined}
              {...sectionDragProps}
            >
              {section.module ? (
                <div
                  className="workqueue-section-header group/wq-section relative flex items-center justify-between"
                  data-draggable={canReorderSection ? "true" : undefined}
                >
                  {canReorderSection ? (
                    <button
                      type="button"
                      data-reorder-handle={`section:${section.module}`}
                      aria-label={t("modules.workqueue.queues.reorder", { name: sectionName })}
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      className="workqueue-grip opacity-0 group-hover/wq-section:opacity-100 group-focus-within/wq-section:opacity-100 focus-visible:opacity-100"
                      onKeyDown={(event) => {
                        const step =
                          event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                        const target = step ? sections[sectionIndex + step] : undefined;
                        if (!target) return;
                        event.preventDefault();
                        focusHandleRef.current = `section:${section.module}`;
                        reorderSection(section.module, target.module);
                      }}
                    >
                      <GripVertical aria-hidden className="size-3.5" />
                    </button>
                  ) : null}
                  <h3 className="text-sm font-semibold">{sectionName}</h3>
                  {currentView.editable ? (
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
              <ul>
                {section.rows.map((row, rowIndex) => {
                  const rowLabel = label(row);
                  const rowDragging =
                    drag?.kind === "queue" && drag.module === section.module && drag.id === row.id;
                  const rowDragProps = canReorderQueue
                    ? {
                        draggable: true,
                        onDragStart: (event: DragEvent) => {
                          event.stopPropagation();
                          event.dataTransfer.effectAllowed = "move";
                          setDrag({ kind: "queue", module: section.module, id: row.id });
                        },
                        onDragEnd: () => setDrag(null),
                        onDragOver: (event: DragEvent) => {
                          if (drag?.kind === "queue" && drag.module === section.module)
                            event.preventDefault();
                        },
                        onDrop: (event: DragEvent) => {
                          if (drag?.kind !== "queue" || drag.module !== section.module) return;
                          event.preventDefault();
                          event.stopPropagation();
                          reorderQueue(section.module, drag.id, row.id);
                          setDrag(null);
                        },
                      }
                    : {};
                  return (
                    <li
                      key={row.id}
                      className="workqueue-row-item group/wq-row relative"
                      data-draggable={canReorderQueue ? "true" : undefined}
                      data-dragging={rowDragging ? "true" : undefined}
                      {...rowDragProps}
                    >
                      {canReorderQueue ? (
                        <button
                          type="button"
                          data-reorder-handle={`queue:${row.id}`}
                          aria-label={t("modules.workqueue.queues.reorder", { name: rowLabel })}
                          aria-keyshortcuts="ArrowUp ArrowDown"
                          className="workqueue-grip opacity-0 group-hover/wq-row:opacity-100 group-focus-within/wq-row:opacity-100 focus-visible:opacity-100"
                          onKeyDown={(event) => {
                            const step =
                              event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                            const target = step ? section.rows[rowIndex + step] : undefined;
                            if (!target) return;
                            event.preventDefault();
                            focusHandleRef.current = `queue:${row.id}`;
                            reorderQueue(section.module, row.id, target.id);
                          }}
                        >
                          <GripVertical aria-hidden className="size-3.5" />
                        </button>
                      ) : null}
                      <QueueRow
                        label={rowLabel}
                        module={row.module}
                        count={counts[row.id]}
                        selected={selected === row.id}
                        buttonRef={selectedRef}
                        onSelect={() => onSelect(row.id)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {open?.kind === "queue" ? (
        <QueueDialog
          {...(open.module ? { module: open.module } : {})}
          existing={rows.map((row) => row.entry)}
          onClose={() => setOpen(null)}
          onSave={async (queues) => {
            await store(currentView, { queues: [...rows.map((row) => row.entry), ...queues] });
            setOpen(null);
            onOpenView(currentView.id, queues[0]?.id);
          }}
        />
      ) : null}
      {open?.kind === "customize" ? (
        <CustomizeQueuesDialog
          view={currentView}
          name={name}
          hidden={rows.filter((row) => hidden(row.id)).map((row) => row.id)}
          layout={preferences.layout}
          onClose={() => setOpen(null)}
          onSave={async ({ hidden: ids, queues, layout }) => {
            if (queues) await store(currentView, { queues });
            const others = preferences.hiddenQueues.filter(
              (key) => !key.startsWith(queueKey(currentView.id, "")),
            );
            await prefer({
              hiddenQueues: [...others, ...ids.map((id) => queueKey(currentView.id, id))],
              ...(layout ? { layout } : {}),
            });
            const removed = queues && rows.some((row) => row.id === selected && row.made);
            if (removed && !queues.some((entry) => "id" in entry && entry.id === selected)) {
              setOpen(null);
              onOpenView(currentView.id, "tasks");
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
