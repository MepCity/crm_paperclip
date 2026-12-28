"use client";

import { zonedDay } from "@crm/core/format";
import type { SortSpec } from "@crm/core/records";
import { isAllDayValue } from "@crm/core/records/activities";
import {
  HOME_QUEUE_VIEW,
  type WorkQueuePreferences,
  type WorkQueueView,
} from "@crm/core/work-queues/types";
import { useRouter } from "next/navigation";
import { type CSSProperties, useEffect, useId, useRef, useState, useTransition } from "react";
import { CellValue } from "@/components/records/list/cell-value";
import { ColumnResizeHandle } from "@/components/records/list/column-resize-handle";
import { clampColumnWidth, parseColumnWidths } from "@/components/records/list/column-widths";
import { listPersonName } from "@/components/records/list/person-name";
import { RecordTableFooter } from "@/components/records/list/record-table-footer";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { isPhoneLayout, useListLayoutPreference } from "@/lib/preferences";
import { recordFormat } from "@/lib/records/record-format";
import { moduleEntry } from "@/modules/directory";
import "./workqueue.css";
import { DateField } from "@/components/records/form/field-input";
import { ACTIVITY_SECTION, type MissingChoice, queueRows, workqueueHref } from "./layout";
import type { MadeQueueData } from "./made-queues";
import { MyQueues, rememberQueue, useMadeCounts } from "./my-queues";
import {
  DEFAULT_WORKQUEUE_PERIOD,
  type NamedWorkqueuePeriod,
  PERIOD_LABELS,
  WORKQUEUE_PERIODS,
  type WorkqueuePeriod,
  workqueuePeriodParam,
} from "./periods";
import { QueueIcon, QueueRow, useQueueLabel } from "./queue-row";
import { PAGE_SIZE, type QueueData, type QueueId, queueDefinitions } from "./queues";
import { isQueueSortable } from "./sort";

const SPECIFIC_DATE = "specific-date";

/** The queue view on screen and everything around it. */
export interface WorkqueueLayout {
  view: WorkQueueView;
  /** In the reader's own order. */
  views: readonly WorkQueueView[];
  preferences: Pick<WorkQueuePreferences, "hiddenViews" | "hiddenQueues" | "layout">;
  /** The choice that could not be opened, because it is gone or no longer shared. */
  missing?: MissingChoice;
}
const HOME: WorkQueueView = {
  id: HOME_QUEUE_VIEW,
  name: "",
  sharing: { access: "only_me", userIds: [], roleIds: [] },
  queues: [],
  revision: 0,
  createdBy: "",
  editable: true,
};
const HOME_LAYOUT: WorkqueueLayout = {
  view: HOME,
  views: [HOME],
  preferences: { hiddenViews: [], hiddenQueues: [], layout: "category" },
};

export function Workqueue({
  accessDenied = false,
  orgSlug,
  user,
  managesUsers = false,
  queues,
  counts = {},
  blueprintCount = 0,
  page,
  queue = "tasks",
  period = DEFAULT_WORKQUEUE_PERIOD,
  sort,
  layout = HOME_LAYOUT,
  made,
  ownerNames = { [user.id]: user.name },
  showWelcome = false,
  onWelcomeDismissed,
}: {
  accessDenied?: boolean;
  orgSlug: string;
  user: { id: string; name: string; role: string };
  /** The row that chooses whose queues to see is only for people others report to. */
  managesUsers?: boolean;
  /** The loaded queues; the page loads only the chosen one. */
  queues: readonly QueueData[];
  /** Counts of every queue, loaded separately; null when the reader may not open that queue. */
  counts?: Partial<Record<QueueId, number | null>>;
  /** Records that wait for a transition of this user; they open in My Jobs. */
  blueprintCount?: number;
  page: number;
  /** The queue named by the address, so that a reload and the back button keep it. */
  queue?: string;
  /** The activity period named by the address; it filters the Tasks, Meetings and Calls queues. */
  period?: WorkqueuePeriod;
  /** The order named by the address; the list view's own order when absent. */
  sort?: SortSpec;
  layout?: WorkqueueLayout;
  /** The opened queue when somebody made it. */
  made?: MadeQueueData;
  ownerNames?: Readonly<Record<string, string>>;
  /** True until this user has dismissed the welcome once, in any browser. */
  showWelcome?: boolean;
  onWelcomeDismissed?: () => Promise<void>;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const orgFormat = useFormat();
  const today = zonedDay(new Date(), orgFormat.timeZone);
  const router = useRouter();
  const [selected, setSelected] = useState(queue);
  useEffect(() => setSelected(queue), [queue]);
  const { view } = layout;
  const selectedQueueRef = useRef<HTMLButtonElement>(null);
  const [welcome, setWelcome] = useState(showWelcome);
  const [notice, setNotice] = useState<string | null>(null);
  const unavailableDescId = useId();
  const unavailable = (what: string) =>
    setNotice(t("modules.workqueue.unavailableNotice", { what }));
  const [pending, startTransition] = useTransition();
  const welcomeTitleId = useId();
  const queueLabel = useQueueLabel();
  const [refreshes, setRefreshes] = useState(0);
  const openedMade = made && { id: made.id, count: "problem" in made ? null : made.count };
  const madeCounts = useMadeCounts(
    orgSlug,
    view,
    layout.preferences.hiddenQueues,
    openedMade,
    refreshes,
  );
  const madeQueue = queueRows(view).find((row) => row.id === selected)?.made;
  const ready = queueDefinitions.find((queue) => queue.id === selected) ?? queueDefinitions[0];
  const definition = madeQueue
    ? {
        module: madeQueue.module,
        linkField: moduleEntry(madeQueue.module)?.list.linkField ?? "",
      }
    : ready;
  const title = madeQueue?.name ?? queueLabel(ready);
  const loadedMade = made && !("problem" in made) && made.id === selected ? made : undefined;
  const problem = made && "problem" in made && made.id === selected ? made.problem : undefined;
  const data = madeQueue ? loadedMade : queues.find((queue) => queue.id === selected);
  // The first column opens the record in a view that leaves out the name of the record.
  const linkField = data?.columns.some((field) => field.apiName === definition.linkField)
    ? definition.linkField
    : data?.columns[0]?.apiName;
  const columns = data?.columns.map((field) => display.adaptField(definition.module, field)) ?? [];
  const base = `/crm/${orgSlug}/workqueue`;
  const periodParam = workqueuePeriodParam(period);
  const href = (queue: string, change: { period?: string; sort?: SortSpec; page?: number } = {}) =>
    workqueueHref(base, { view: view.id, queue, period: periodParam, ...change });
  const periodKey = typeof period === "string" ? period : SPECIFIC_DATE;
  const periodLabel =
    typeof period === "string"
      ? t(PERIOD_LABELS[period])
      : `${t("modules.workqueue.periods.specificDate")}: ${new Date(
          `${period.date}T12:00:00Z`,
        ).toLocaleDateString(orgFormat.language ?? orgFormat.locale, {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })}`;
  const pageHref = (page: number) => href(selected, { page, ...(sort ? { sort } : {}) });
  const readyCount = (id: QueueId) =>
    queues.find((queue) => queue.id === id)?.count ?? counts[id] ?? 0;
  const [pickingDate, setPickingDate] = useState(false);
  const [specificDate, setSpecificDate] = useState(
    typeof period === "string" ? today : period.date,
  );
  const [storedWidthsRaw, setStoredWidthsRaw] = useListLayoutPreference(
    `workqueue-column-widths:${view.id}:${selected}`,
    "{}",
  );
  const columnWidths = parseColumnWidths(storedWidthsRaw);
  const [widthDraft, setWidthDraft] = useState<{ field: string; width: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset draft width when switching queue or view
  useEffect(() => {
    setWidthDraft(null);
  }, [view.id, selected]);
  const widthOf = (field: string) =>
    widthDraft?.field === field ? widthDraft.width : columnWidths[field];
  const hasCustomWidths = widthDraft !== null || Object.keys(columnWidths).length > 0;
  const columnStyle = (field: string): CSSProperties | undefined => {
    const width = widthOf(field);
    return width === undefined ? undefined : { width, minWidth: width, maxWidth: width };
  };
  function resizeColumn(field: string, width: number | null) {
    setStoredWidthsRaw((raw) => {
      const current = parseColumnWidths(raw);
      const { [field]: _, ...others } = current;
      const next = width === null ? others : { ...others, [field]: clampColumnWidth(width) };
      return Object.keys(next).length ? JSON.stringify(next) : "{}";
    });
  }
  function choosePeriod(next: WorkqueuePeriod) {
    setPickingDate(false);
    const param = workqueuePeriodParam(next);
    // A new period starts again on page 1; the address keeps it for reload and Back.
    startTransition(() => router.push(href(selected, { period: param }), { scroll: false }));
  }
  function sortBy(field: string) {
    const applied = data?.result.sort;
    const order = applied?.field === field && applied.order === "asc" ? "desc" : "asc";
    startTransition(() =>
      router.replace(href(selected, { sort: { field, order } }), { scroll: false }),
    );
  }
  /**
   * The address changes at once and not when its rows arrive, so that a reload right after the
   * choice opens what was chosen.
   */
  function go(address: string) {
    window.history.replaceState(null, "", address);
    startTransition(() => router.refresh());
  }
  /** Opens a queue view, on the named queue or its first one. */
  function openView(id: string, queue?: string) {
    const target = layout.views.find((item) => item.id === id);
    const first = target && id !== HOME_QUEUE_VIEW ? queueRows(target)[0]?.id : undefined;
    const next = queue ?? first ?? "tasks";
    if (!isPhoneLayout()) rememberQueue(orgSlug, id, next);
    const address = workqueueHref(base, { view: id, queue: next, period: periodParam });
    go(address);
  }
  function select(id: string) {
    setSelected(id);
    if (!isPhoneLayout()) rememberQueue(orgSlug, view.id, id);
    const address = href(id);
    // A queue already loaded on page 1 only changes the address, unless the answer for another
    // queue is still on its way: that one would bring its own address and queue back.
    if (!pending && page === 1 && queues.some((loaded) => loaded.id === id))
      window.history.replaceState(null, "", address);
    else go(address);
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-bg text-text">
      {managesUsers ? (
        <div className="flex items-stretch border-b border-border bg-surface">
          <div className="workqueue-user-panel flex items-center gap-3 border-b-2 border-primary px-4 py-3">
            <Icons.userRound
              aria-hidden
              className="size-9 rounded-full bg-bg p-1 text-text-muted"
            />
            <div>
              <div className="font-semibold">{user.name}</div>
              <div className="text-sm text-text-muted">{user.role}</div>
            </div>
          </div>
          <Button
            variant="ghost"
            aria-label={t("modules.workqueue.selectUsers")}
            aria-describedby={unavailableDescId}
            className="border-x border-border px-4"
            onPress={() => unavailable(t("modules.workqueue.userSelection"))}
          >
            <Icons.plus aria-hidden className="size-5" />
          </Button>
        </div>
      ) : null}
      <span id={unavailableDescId} hidden>
        {t("modules.workqueue.unavailableSrOnly")}
      </span>
      <div className="workqueue-body flex min-h-0 flex-1 gap-4 p-4">
        <aside
          aria-label={t("modules.workqueue.workqueue")}
          className="workqueue-rail w-72 shrink-0 overflow-auto rounded-md border border-panel-border bg-surface p-4"
        >
          <h2 className="mb-2 font-semibold">{t("modules.workqueue.myOpenActivity")}</h2>
          <MenuTrigger>
            <Button
              variant="ghost"
              className="workqueue-period"
              aria-label={t("modules.workqueue.activityPeriodLabel", { period: periodLabel })}
            >
              <span>{periodLabel}</span>
              <Icons.chevronDown aria-hidden className="size-3" />
            </Button>
            <Menu
              aria-label={t("modules.home.activityPeriod")}
              selectionMode="single"
              selectedKeys={[periodKey]}
              onAction={(key) => {
                if (key === SPECIFIC_DATE) setPickingDate(true);
                else choosePeriod(key as NamedWorkqueuePeriod);
              }}
            >
              {[
                ...WORKQUEUE_PERIODS.map((id) => ({ id, label: t(PERIOD_LABELS[id]) })),
                { id: SPECIFIC_DATE, label: t("modules.workqueue.periods.specificDate") },
              ].map((choice) => (
                <MenuItem key={choice.id} id={choice.id} textValue={choice.label}>
                  <span className="flex items-center gap-2">
                    {choice.id === periodKey && <Icons.check className="size-4" aria-hidden />}
                    <span>{choice.label}</span>
                    {choice.id === SPECIFIC_DATE && (
                      <Icons.chevronRight className="ml-auto size-3" aria-hidden />
                    )}
                  </span>
                </MenuItem>
              ))}
            </Menu>
          </MenuTrigger>
          {pickingDate && (
            <form
              className="mb-2 flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (/^\d{4}-\d{2}-\d{2}$/.test(specificDate)) choosePeriod({ date: specificDate });
              }}
            >
              <DateField
                label={t("modules.workqueue.periods.specificDate")}
                value={specificDate}
                onModelChange={(value) => setSpecificDate(value ?? "")}
                autoFocus
              />
              <Button type="submit" variant="secondary">
                {t("modules.workqueue.periods.apply")}
              </Button>
            </form>
          )}
          {queueDefinitions
            .filter((item) => item.section === ACTIVITY_SECTION)
            .map((item) => (
              <QueueRow
                key={item.id}
                label={queueLabel(item)}
                module={item.module}
                count={readyCount(item.id)}
                selected={selected === item.id}
                buttonRef={selectedQueueRef}
                onSelect={() => select(item.id)}
              />
            ))}
          <h2 className="workqueue-divider mb-2 mt-5 font-semibold">
            {t("modules.workqueue.myJobs")}
          </h2>
          <Button
            variant="ghost"
            className="workqueue-row"
            aria-label={`${t("modules.workqueue.blueprint")} ${blueprintCount}`}
            onPress={() => router.push(`/crm/${orgSlug}/tab/Approvals?tab=blueprint`)}
          >
            <QueueIcon module="blueprint" />
            <span className="workqueue-label">{t("modules.workqueue.blueprint")}</span>
            <span className="workqueue-count">{blueprintCount}</span>
          </Button>
          <MyQueues
            // A window left open does not carry over to another queue view.
            key={view.id}
            orgSlug={orgSlug}
            {...layout}
            ownerNames={ownerNames}
            counts={{
              ...Object.fromEntries(queueDefinitions.map(({ id }) => [id, readyCount(id)])),
              ...madeCounts,
            }}
            selected={selected}
            selectedRef={selectedQueueRef}
            onSelect={select}
            onOpenView={openView}
            onNotice={setNotice}
          />
        </aside>
        <section
          aria-label={t("modules.workqueue.queueRegion", {
            queue: title,
          })}
          aria-busy={pending}
          className="workqueue-table flex min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
        >
          {layout.missing ? (
            <p role="status" className="border-b border-border px-5 py-2 text-sm text-text-muted">
              {t(
                layout.missing === "view"
                  ? "modules.workqueue.queues.viewGone"
                  : "modules.workqueue.queues.queueGone",
              )}
            </p>
          ) : null}
          {problem === "view" || problem === "field" ? (
            <div
              role="alert"
              className="flex flex-1 flex-col items-center justify-center bg-bg p-12 text-center"
            >
              <Icons.warning aria-hidden className="mb-8 size-28 text-accent-orange" />
              <h2 className="max-w-2xl text-xl font-semibold">
                {t(
                  problem === "view"
                    ? "modules.workqueue.queues.listViewGoneTitle"
                    : "modules.workqueue.queues.fieldGoneTitle",
                )}
              </h2>
              <p className="mt-5 max-w-2xl text-text-muted">
                {t(
                  problem === "view"
                    ? "modules.workqueue.queues.listViewGone"
                    : "modules.workqueue.queues.fieldGone",
                )}
              </p>
            </div>
          ) : accessDenied || problem === "module" ? (
            <div
              role="alert"
              className="flex flex-1 flex-col items-center justify-center bg-bg p-12 text-center"
            >
              <Icons.warning aria-hidden className="mb-8 size-28 text-accent-orange" />
              <h2 className="max-w-2xl text-xl font-semibold">
                {t("modules.workqueue.permissionTitle")}
              </h2>
              <p className="mt-5 max-w-2xl text-text-muted">
                {t("modules.workqueue.permissionDescription")}
              </p>
            </div>
          ) : (
            <>
              <header className="flex items-center gap-2 border-b border-border px-5 py-4">
                <h2 className="text-xl font-semibold">{title}</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("modules.workqueue.refreshQueue")}
                  isDisabled={pending}
                  onPress={() => {
                    setRefreshes((times) => times + 1);
                    startTransition(() => router.refresh());
                  }}
                >
                  <Icons.refresh aria-hidden className="size-4" />
                </Button>
                <div className="ml-auto flex gap-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("modules.workqueue.filter")}
                    aria-describedby={unavailableDescId}
                    onPress={() => unavailable(t("modules.workqueue.filter"))}
                  >
                    <Icons.filter aria-hidden className="size-4" />
                    <span className="ml-2">{t("modules.workqueue.filter")}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("modules.workqueue.help")}
                    aria-describedby={unavailableDescId}
                    onPress={() => unavailable(t("modules.workqueue.help"))}
                  >
                    <span aria-hidden className="px-1 font-semibold">
                      ?
                    </span>
                  </Button>
                </div>
              </header>
              {notice && (
                <p
                  role="status"
                  className="border-b border-border px-5 py-2 text-sm text-text-muted"
                >
                  {notice}
                </p>
              )}
              <div className="workqueue-table-scroll min-h-0 flex-1 overflow-auto">
                <table
                  data-resized={hasCustomWidths ? "true" : undefined}
                  className={`${hasCustomWidths ? "w-max min-w-full" : "w-full"} border-collapse text-left text-md`}
                  // Every column of a wide list view stays readable; the table scrolls sideways.
                  style={
                    !hasCustomWidths && columns.length > 6
                      ? { minWidth: `${columns.length * 10}rem` }
                      : undefined
                  }
                >
                  <thead>
                    <tr>
                      {columns.map((field) => (
                        <th
                          key={field.apiName}
                          scope="col"
                          aria-label={field.label}
                          style={columnStyle(field.apiName)}
                          aria-sort={
                            data?.result.sort.field !== field.apiName
                              ? undefined
                              : data.result.sort.order === "asc"
                                ? "ascending"
                                : "descending"
                          }
                          className="relative whitespace-nowrap border-b-2 border-panel-border px-5 py-3 font-normal"
                        >
                          {isQueueSortable(field) ? (
                            <button
                              type="button"
                              className="workqueue-sort"
                              onClick={() => sortBy(field.apiName)}
                            >
                              {field.label}
                            </button>
                          ) : (
                            field.label
                          )}
                          <ColumnResizeHandle
                            label={field.label}
                            width={columnWidths[field.apiName]}
                            onDraft={(width) =>
                              setWidthDraft(width === null ? null : { field: field.apiName, width })
                            }
                            onResize={(width) => resizeColumn(field.apiName, width)}
                          />
                        </th>
                      ))}
                      <th scope="col" className="border-b-2 border-panel-border">
                        <span className="sr-only">{t("modules.workqueue.settings")}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("modules.workqueue.viewSettings")}
                          aria-describedby={unavailableDescId}
                          onPress={() => unavailable(t("modules.workqueue.viewSettings"))}
                        >
                          <Icons.settingsSliders aria-hidden className="size-4" />
                        </Button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.result.records.map((record) => (
                      <tr key={record.id}>
                        {columns.map((field) => {
                          const due =
                            selected === "tasks" && field.apiName === "Due_Date"
                              ? dueLabel(record.fields.Due_Date, today, t)
                              : null;
                          return (
                            <td
                              key={field.apiName}
                              style={columnStyle(field.apiName)}
                              className="min-w-40 border-b border-row-separator px-5 py-2 align-top"
                            >
                              {due ? (
                                <span className={due.late ? "text-danger" : undefined}>
                                  {due.label}
                                </span>
                              ) : (
                                <CellValue
                                  field={field}
                                  value={listPersonName(
                                    definition.module,
                                    field.apiName,
                                    record.fields[field.apiName] ?? null,
                                    record.fields.Salutation,
                                  )}
                                  href={
                                    field.apiName === linkField
                                      ? moduleRecordPath(orgSlug, definition.module, record.id)
                                      : undefined
                                  }
                                  orgSlug={orgSlug}
                                  ownerNames={ownerNames}
                                  format={recordFormat(orgFormat, record.fields)}
                                  dateOnly={isAllDayValue(record, field.apiName)}
                                />
                              )}
                            </td>
                          );
                        })}
                        <td className="border-b border-row-separator" />
                      </tr>
                    ))}
                  </tbody>
                </table>
                {data?.result.records.length === 0 && (
                  <p className="p-6 text-text-muted">{t("common.empty")}</p>
                )}
              </div>
              {data && (
                <RecordTableFooter
                  total={data.count}
                  page={page}
                  pageSize={PAGE_SIZE}
                  recordCount={data.result.records.length}
                  moreRecords={data.result.moreRecords}
                  previousHref={page > 1 ? pageHref(page - 1) : null}
                  nextHref={data.result.moreRecords ? pageHref(page + 1) : null}
                />
              )}
            </>
          )}
        </section>
      </div>
      <TopAlignedModal
        isOpen={welcome}
        animateEntry={false}
        aria-labelledby={welcomeTitleId}
        panelClassName="w-full! max-w-3xl max-h-full overflow-auto rounded-b-xl!"
      >
        <div className="flex min-h-80 flex-col items-stretch gap-8 bg-linear-to-br from-primary-subtle to-bg p-8 sm:flex-row sm:items-center sm:p-12">
          <div
            aria-hidden="true"
            className="min-w-0 flex-1 rounded-lg border border-panel-border bg-surface p-5 shadow-lg sm:-rotate-12"
          >
            <div className="mb-3 font-semibold">{t("modules.workqueue.myOpenActivity")}</div>
            <div className="mb-3 rounded border border-border px-3 py-2 text-sm">
              {t("modules.workqueue.todayOverdue")}
            </div>
            {[
              { id: "tasks", label: t("metadata.modules.Tasks.plural") },
              { id: "meetings", label: t("metadata.modules.Meetings.plural") },
              { id: "calls", label: t("metadata.modules.Calls.plural") },
            ].map(({ id, label }) => (
              <div key={id} className="flex items-center gap-3 border-b border-border py-3">
                <Icons.task className="size-5 text-primary" />
                {label}
              </div>
            ))}
            <div className="mt-4 font-semibold">{t("modules.workqueue.myWorkqueue")}</div>
          </div>
          <div className="flex-1 space-y-4 text-sm font-semibold">
            {[
              t("modules.workqueue.allInOne"),
              t("modules.workqueue.approvalsWaiting"),
              t("modules.workqueue.neverMiss"),
              t("modules.workqueue.quickActions"),
            ].map((label) => (
              <div
                key={label}
                className="rounded-lg border border-panel-border bg-surface p-4 shadow-sm"
              >
                {label}
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-8 p-8 max-md:flex-wrap max-md:gap-3 max-md:p-4">
          <div>
            <h2 id={welcomeTitleId} className="mb-3 text-xl font-semibold">
              {t("modules.workqueue.welcomeTitle")}
            </h2>
            <p>{t("modules.workqueue.welcomeDesc")}</p>
          </div>
          <Button
            autoFocus
            onPress={() => {
              // A failed save only means the welcome is shown once more.
              void onWelcomeDismissed?.()?.catch(() => {});
              setWelcome(false);
              setTimeout(() => {
                selectedQueueRef.current?.focus();
              }, 0);
            }}
          >
            {t("modules.workqueue.getStarted")}
          </Button>
        </div>
      </TopAlignedModal>
    </div>
  );
}

/** How a task's due date is told: its day in words today and after it, else null for the date. */
function dueLabel(
  value: unknown,
  today: string,
  t: (key: MessageKey, values?: MessageValues) => string,
): { label: string; late: boolean } | null {
  if (value === today) return { label: t("modules.workqueue.periods.today"), late: false };
  const label = overdueLabel(value, today, t);
  return label ? { label, late: true } : null;
}

/** `today` is the reader's day (`YYYY-MM-DD`). Calendar-day arithmetic avoids daylight-saving changes in relative lateness. */
export function overdueLabel(
  value: unknown,
  today: string,
  t?: (key: MessageKey, values?: MessageValues) => string,
): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const days = Math.round((Date.parse(today) - Date.parse(value)) / 86400000);
  if (days <= 0) return null;
  if (t) return t("modules.workqueue.lateByDays", { count: days });
  return `Late by ${days} ${days === 1 ? "day" : "days"}`;
}
