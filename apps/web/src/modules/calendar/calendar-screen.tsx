"use client";

import { zonedDay } from "@crm/core/format";
import type { FieldValue, RecordData } from "@crm/core/records";
import { APPOINTMENTS } from "@crm/core/records/booking";
import { foldCase } from "@crm/core/text";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ownMeetingsForFile,
  rememberCalendarViewAction,
  saveCalendarPreferencesAction,
} from "@/app/crm/[orgSlug]/calendar/actions";
import { addDays, monthDays, wallMinute } from "@/components/calendar/calendar-date";
import {
  type CalendarMove,
  type CalendarSelection,
  lastDayOf,
  shiftWall,
  weekdayOf,
} from "@/components/calendar/calendar-interactions";
import { CalendarMonthGrid } from "@/components/calendar/calendar-month-grid";
import { CalendarTimeGrid } from "@/components/calendar/calendar-time-grid";
import type { CalendarEvent } from "@/components/calendar/layout-timed-events";
import { DeleteNote } from "@/components/records/delete-note";
import {
  type SeriesScope,
  SeriesScopeDialog,
} from "@/components/records/series/series-scope-dialog";
import {
  deleteSeriesFromHere,
  fetchSeries,
  saveWithLater,
} from "@/components/records/series/use-series";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModulePermission, usePermissions } from "@/lib/access";
import { useClientRecordService } from "@/lib/api/client/provider";
import { moduleCreatePath, moduleRecordEditPath, moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { usePreference } from "@/lib/preferences";
import {
  type AppointmentAction,
  AppointmentDialog,
  appointmentActions,
} from "@/modules/appointments/appointment-dialogs";
import { AppointmentInformationDialog } from "@/modules/appointments/appointment-information-dialog";
import { CallCreateDialog } from "@/modules/calls/calls-create-control";
import { MeetingInformationDialog } from "@/modules/meetings/meeting-information-dialog";
import { CalendarDatePicker, DateTitle, MonthPicker } from "./calendar-date-picker";
import { CalendarImportDialog } from "./calendar-import-dialog";
import {
  CALENDAR_KINDS,
  CALENDAR_MODULE,
  CALENDAR_TAB,
  CALENDAR_VIEWS,
  type CalendarItem,
  type CalendarKind,
  type CalendarLocation,
  type CalendarPreferences,
  type CalendarView,
  calendarSearch,
  loadCalendarItems,
  loadOverdueItems,
  movePatch,
  selectionValues,
  shiftDate,
  spanOf,
  undoPatch,
  visibleRange,
  type WorkWeek,
  wallInstant,
  wallTime,
} from "./calendar-model";
import { downloadIcs } from "./ics";
import { minuteOfTime } from "./preferences";
import {
  UnavailabilityDetails,
  UnavailableDialog,
  type UnavailableSpan,
  useUnavailability,
} from "./unavailability";
import { isWorkWeek, useWeekdayNames, WorkWeekFields } from "./work-week-fields";
import "./calendar.css";

/** The reference shows at most this many overdue activities and "50+" beyond. */
const OVERDUE_SHOWN = 50;
const SIDEBAR_DEFAULT_WIDTH = 260;
const SIDEBAR_MAX_WIDTH = SIDEBAR_DEFAULT_WIDTH + 100;
const SIDEBAR_KEY_STEP = 20;
const clampSidebarWidth = (value: number) =>
  Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_DEFAULT_WIDTH, Math.round(value)));

function CalendarSidebarResizeHandle({
  width,
  onDraft,
  onResize,
}: {
  width: number;
  onDraft: (width: number | null) => void;
  onResize: (width: number) => void;
}) {
  const t = useUiTranslations();
  const drag = useRef<{ x: number; width: number; next: number | null } | null>(null);
  const stop = (keep: boolean) => {
    const next = drag.current?.next ?? null;
    drag.current = null;
    onDraft(null);
    if (keep && next !== null) onResize(next);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a rule cannot take focus or be dragged.
    <div
      role="separator"
      tabIndex={0}
      data-part="resize"
      aria-orientation="vertical"
      aria-label={t("modules.calendar.resizePanel")}
      aria-valuemin={SIDEBAR_DEFAULT_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      title={t("modules.calendar.resizePanelHelp")}
      className="calendar-sidebar-resize"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { x: event.clientX, width, next: null };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        const moved = event.clientX - drag.current.x;
        if (moved === 0 && drag.current.next === null) return;
        drag.current.next = clampSidebarWidth(drag.current.width + moved);
        onDraft(drag.current.next);
      }}
      onPointerUp={() => stop(true)}
      onPointerCancel={() => stop(false)}
      onDoubleClick={() => onResize(SIDEBAR_DEFAULT_WIDTH)}
      onKeyDown={(event) => {
        if (event.key === "Delete" || event.key === "Backspace" || event.key === "Home")
          onResize(SIDEBAR_DEFAULT_WIDTH);
        else if (event.key === "End") onResize(SIDEBAR_MAX_WIDTH);
        else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
          onResize(
            clampSidebarWidth(
              width + (event.key === "ArrowRight" ? SIDEBAR_KEY_STEP : -SIDEBAR_KEY_STEP),
            ),
          );
        else return;
        event.preventDefault();
      }}
    />
  );
}
const KIND_ICON = {
  meeting: Icons.calendar,
  call: Icons.phone,
  task: Icons.task,
  appointment: Icons.clock,
} as const;

type Notice = { tone: "success" | "error"; text: string; undo?: () => void };
type Anchor = { item: CalendarItem; ref: RefObject<HTMLElement | null> };

export function CalendarScreen({
  orgSlug,
  userId,
  initialLocation,
  initialPreferences,
  businessHours = null,
  holidays = [],
  seriesTimeZone,
}: {
  orgSlug: string;
  userId: string;
  initialLocation: CalendarLocation;
  initialPreferences: CalendarPreferences;
  /** The organization's own hours, when it has set them. */
  businessHours?: WorkWeek | null;
  /** Days nobody of the organization works, as `YYYY-MM-DD`. */
  holidays?: readonly { date: string; name: string }[];
  /** The clock repeating meetings are made by, the one of the organization. */
  seriesTimeZone?: string;
}) {
  const router = useRouter();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const timeZone = orgFormat.timeZone;
  const locale = orgFormat.language ?? orgFormat.locale;
  const [location, setLocation] = useState(initialLocation);
  const { view, date, mine } = location;
  const seesAppointments = useModulePermission(APPOINTMENTS, "view");
  const mayBook = useModulePermission(APPOINTMENTS, "create");
  const permissions = usePermissions();
  const shownKinds = CALENDAR_KINDS.filter((kind) => kind !== "appointment" || seesAppointments);
  const kinds = location.kinds.filter((kind) => shownKinds.includes(kind));
  /** Start of a new appointment; null while its window is closed. */
  const [booking, setBooking] = useState<{ start?: string } | null>(null);
  const [changing, setChanging] = useState<{
    record: RecordData;
    action: AppointmentAction;
    start?: string;
  } | null>(null);
  const [preferences, setPreferences] = useState(initialPreferences);
  const weekStartsOn = preferences.weekStartsOn;
  const [storedSidebarWidth, setStoredSidebarWidth] = usePreference(
    "calendar.sidebar.width",
    SIDEBAR_DEFAULT_WIDTH,
  );
  const [draftSidebarWidth, setDraftSidebarWidth] = useState<number | null>(null);
  const sidebarWidth = clampSidebarWidth(draftSidebarWidth ?? storedSidebarWidth);
  const [panelOpen, setPanelOpen] = useState(true);
  const hidePanelRef = useRef<HTMLButtonElement>(null);
  const showPanelRef = useRef<HTMLButtonElement>(null);
  const focusPanelToggle = useRef(false);
  const togglePanel = (open: boolean) => {
    focusPanelToggle.current = true;
    setPanelOpen(open);
  };
  useLayoutEffect(() => {
    if (!focusPanelToggle.current) return;
    focusPanelToggle.current = false;
    (panelOpen ? hidePanelRef : showPanelRef).current?.focus();
  }, [panelOpen]);
  const [miniDate, setMiniDate] = useState(date);
  const [search, setSearch] = useState("");
  const [nowWall, setNowWall] = useState(() => wallTime(Date.now(), timeZone));
  const today = nowWall.slice(0, 10);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [opened, setOpened] = useState<Anchor | null>(null);
  const [dayList, setDayList] = useState<{
    day: string;
    ref: RefObject<HTMLElement | null>;
  } | null>(null);
  const [overdueOpen, setOverdueOpen] = useState(false);
  const overdueRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<Record<string, FieldValue> | null>(null);
  const [picked, setPicked] = useState<{
    values: ReturnType<typeof selectionValues>;
    ref: RefObject<HTMLElement | null>;
  } | null>(null);
  const [callStart, setCallStart] = useState<string | null>(null);
  const [seriesQuestion, setSeriesQuestion] = useState<
    | { action: "edit"; item: CalendarItem; patch: Record<string, FieldValue> }
    | { action: "delete"; item: CalendarItem }
    | null
  >(null);
  const [deleting, setDeleting] = useState<CalendarItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const canImport = useModulePermission("Events", "create");
  async function exportCalendar() {
    try {
      downloadIcs(await ownMeetingsForFile(orgSlug), "calendar.ics");
    } catch {
      toast({ variant: "danger", title: t("modules.calendar.exportFailed") });
    }
  }
  /** Where a saved move put an item, shown until the calendar is read again. */
  const [moved, setMoved] = useState<Record<string, { start: string; end: string }>>({});

  useEffect(() => {
    const tick = () => setNowWall(wallTime(Date.now(), timeZone));
    tick();
    const timer = setInterval(tick, 30_000);
    return () => clearInterval(timer);
  }, [timeZone]);

  // The address keeps view, date, calendar and types: a reload or Back shows the same calendar.
  useEffect(() => {
    const next = calendarSearch(location);
    if (window.location.search !== next)
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${next}`);
  }, [location]);

  const update = (patch: Partial<CalendarLocation>) =>
    setLocation((current) => ({ ...current, ...patch }));
  const selectDate = (value: string) => {
    update({ date: value });
    setMiniDate(value);
  };
  const chooseView = (next: CalendarView) => {
    if (next === view) return;
    update({ view: next });
    setPreferences((now) => ({ ...now, defaultView: next }));
    // Only the next opening depends on it; there is nothing to tell when it fails.
    void rememberCalendarViewAction(orgSlug, next).catch(() => {});
  };
  const openDay = (value: string) => {
    selectDate(value);
    chooseView("day");
  };

  const range = visibleRange(date, view, weekStartsOn);
  const miniRange = visibleRange(miniDate, "month", weekStartsOn);
  const itemQuery = (span: typeof range) => ({
    queryKey: [
      "calendar",
      orgSlug,
      userId,
      "items",
      mine,
      kinds.join(),
      span.start,
      span.end,
      timeZone,
    ],
    queryFn: () => loadCalendarItems(service, span, timeZone, { mine, kinds }),
  });
  const items = useQuery(itemQuery(range));
  const miniItems = useQuery({ ...itemQuery(miniRange), enabled: panelOpen });
  const overdue = useQuery({
    queryKey: ["calendar", orgSlug, userId, "overdue", mine, kinds.join(), today, timeZone],
    queryFn: () => loadOverdueItems(service, timeZone, { mine, kinds }),
  });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["calendar", orgSlug, userId] });
    setMoved({});
  };

  const times = useUnavailability(orgSlug, userId, range, timeZone, mine);
  const miniTimes = useUnavailability(orgSlug, userId, miniRange, timeZone, mine, panelOpen);
  const [marking, setMarking] = useState<UnavailableSpan | null>(null);
  const [blockId, setBlockId] = useState<string | null>(null);
  const block = times.blocks.find((entry) => entry.event.id === blockId);
  const byId = useMemo(
    () => new Map((items.data ?? []).map((item) => [item.id, item])),
    [items.data],
  );
  const shown = useMemo(
    () =>
      (items.data ?? []).map((item) => (moved[item.id] ? { ...item, ...moved[item.id] } : item)),
    [items.data, moved],
  );
  const miniDays = monthDays(miniDate, weekStartsOn).flat();
  const markedDays = new Set<string>();
  for (const event of [
    ...(miniItems.data ?? []),
    ...miniTimes.blocks.map((entry) => entry.event),
  ]) {
    const displayed = moved[event.id] ? { ...event, ...moved[event.id] } : event;
    const first = displayed.start.slice(0, 10);
    const last = lastDayOf(displayed);
    for (const day of miniDays) {
      if (day >= first && day <= last) markedDays.add(day);
    }
  }

  const clock = (time: string) => {
    const hour = Number(time.slice(0, 2));
    if (orgFormat.clock === 24) return `${String(hour).padStart(2, "0")}:${time.slice(3, 5)}`;
    const suffix = t(hour < 12 ? "modules.calendar.morning" : "modules.calendar.afternoon");
    return `${String(hour % 12 || 12).padStart(2, "0")}:${time.slice(3, 5)} ${suffix}`;
  };
  const dayName = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Date(`${value}T12:00:00Z`).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
  const kindLabel = (kind: CalendarKind) => t(`modules.calendar.kinds.${kind}`);
  const titleOf = (item: CalendarItem) => item.title || kindLabel(item.kind);
  const whenOf = (item: CalendarItem) =>
    item.allDay
      ? `${dayName(item.start.slice(0, 10), { day: "numeric", month: "short", year: "numeric" })}, ${t("modules.calendar.allDayItem")}`
      : `${dayName(item.start.slice(0, 10), { day: "numeric", month: "short", year: "numeric" })}, ${t(
          "modules.calendar.timeRange",
          { start: clock(item.start.slice(11)), end: clock(item.end.slice(11)) },
        )}`;
  const itemOf = (event: CalendarEvent) => byId.get(event.id);
  const renderEvent = (event: CalendarEvent): ReactNode => {
    const item = itemOf(event);
    if (!item) return <span className="truncate">{event.title}</span>;
    const Icon = KIND_ICON[item.kind];
    return (
      <span className="flex min-w-0 items-center gap-1">
        <Icon aria-hidden className="size-3 shrink-0" />
        {!item.allDay && (
          <span className="shrink-0 font-semibold">{clock(event.start.slice(11))}</span>
        )}
        <span className="truncate">{titleOf(item)}</span>
      </span>
    );
  };
  const renderMonthEvent = (event: CalendarEvent): ReactNode => {
    const item = itemOf(event);
    if (!item) return <span className="truncate">{event.title}</span>;
    const Icon = KIND_ICON[item.kind];
    return (
      <span className="flex w-full min-w-0 items-center gap-1">
        <Icon aria-hidden className="calendar-month-icon size-3 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-semibold">{titleOf(item)}</span>
        {!item.allDay && (
          <span className="ml-auto shrink-0 text-[length:var(--size-calendar-month-time-font)] text-text-muted">
            {clock(event.start.slice(11))}
          </span>
        )}
      </span>
    );
  };
  const eventLabel = (event: CalendarEvent) => {
    const item = itemOf(event);
    if (!item) return event.title;
    return t("modules.calendar.itemLabel", {
      kind: kindLabel(item.kind),
      title: titleOf(item),
      time: whenOf({ ...item, start: event.start, end: event.end }),
    });
  };
  const eventClassName = (event: CalendarEvent) => {
    const item = itemOf(event);
    if (!item) return "calendar-item--unavailable";
    return `calendar-item--${item.kind}${item.done ? " calendar-item--done" : ""}${item.overdue ? " calendar-item--overdue" : ""}${item.locked ? " calendar-item--locked" : ""}`;
  };
  const openItem = (event: CalendarEvent, target: HTMLElement) => {
    const item = itemOf(event) ?? overdue.data?.find((entry) => entry.id === event.id);
    if (item) setOpened({ item, ref: { current: target } });
    else if (times.blocks.some((entry) => entry.event.id === event.id)) setBlockId(event.id);
  };

  // Creating: a picked range opens the meeting window with it, in the reader's zone.
  // A click on an empty slot asks first which activity to put there.
  const select = (selection: CalendarSelection, slot?: HTMLElement) => {
    const values = selectionValues(selection, timeZone);
    if (slot) setPicked({ values, ref: { current: slot } });
    else setDraft(values);
  };

  const failure = (error: unknown) => {
    const code = (error as { code?: string } | null)?.code;
    if (code === "record_locked" || code === "record_locked_for_approval" || code === "forbidden")
      return t("modules.calendar.lockedRefused");
    const reason = error instanceof Error ? error.message : "";
    return t("modules.calendar.saveFailed", { reason });
  };

  /** Saves a move after checking nobody changed the record since it was drawn. */
  async function saveMove(
    item: CalendarItem,
    patch: Record<string, FieldValue>,
    scope: SeriesScope,
    displayed?: { start: string; end: string },
  ) {
    const module = CALENDAR_MODULE[item.kind];
    if (displayed) setMoved((current) => ({ ...current, [item.id]: displayed }));
    try {
      const fresh = await service.get(module, item.recordId);
      if (item.modifiedTime && fresh.fields.Modified_Time !== item.modifiedTime) {
        setNotice({ tone: "error", text: t("modules.calendar.conflict") });
        await refresh();
        return;
      }
      if (scope === "later") {
        const fields = Object.keys(patch);
        const seen = Object.fromEntries(fields.map((name) => [name, fresh.fields[name] ?? null]));
        const metadata = await service.getModule(module);
        await saveWithLater(orgSlug, metadata, item.recordId, { input: patch, seen, fields });
      } else await service.update(module, item.recordId, patch);
      const undo =
        scope === "this"
          ? async () => {
              setNotice(null);
              try {
                await service.update(module, item.recordId, undoPatch(item, patch));
                setNotice({ tone: "success", text: t("modules.calendar.undone") });
              } catch (error) {
                setNotice({ tone: "error", text: failure(error) });
              }
              await refresh();
            }
          : undefined;
      setNotice({
        tone: "success",
        text: t("modules.calendar.moved", { title: titleOf(item) }),
        undo,
      });
    } catch (error) {
      setNotice({ tone: "error", text: failure(error) });
    }
    await refresh();
  }

  /** Moving and completing an appointment ask what its own page asks. */
  async function changeAppointment(item: CalendarItem, action: AppointmentAction, start?: string) {
    setOpened(null);
    try {
      const record = await service.get(APPOINTMENTS, item.recordId);
      if (
        !appointmentActions(record).includes(action) ||
        permissions?.features.appointments?.[action] === false
      ) {
        setNotice({ tone: "error", text: t("modules.calendar.lockedRefused") });
        await refresh();
        return;
      }
      setChanging({ record, action, start });
    } catch (error) {
      setNotice({ tone: "error", text: failure(error) });
    }
  }

  async function move(event: CalendarEvent, change: CalendarMove) {
    const item = itemOf(event);
    if (!item) return;
    const patch = movePatch(item, change, timeZone);
    if (!patch) return;
    if (item.locked) {
      setNotice({ tone: "error", text: t("modules.calendar.lockedRefused") });
      return;
    }
    if (item.kind === "appointment") {
      await changeAppointment(item, "reschedule", String(patch.Appointment_Start_Time));
      return;
    }
    const displayed =
      change.kind === "days"
        ? {
            start: `${addDays(item.start.slice(0, 10), change.days)}${item.start.slice(10)}`,
            end: `${addDays(item.end.slice(0, 10), change.days)}${item.end.slice(10)}`,
          }
        : {
            start: change.start,
            end:
              change.end ?? shiftWall(item.end, wallMinute(change.start) - wallMinute(item.start)),
          };
    if (item.recurring) {
      let series: Awaited<ReturnType<typeof fetchSeries>>;
      try {
        series = await fetchSeries(orgSlug, CALENDAR_MODULE[item.kind], item.recordId);
      } catch {
        // Without the answer nobody would be asked whether the later occurrences move too.
        setNotice({ tone: "error", text: t("records.series.unknown") });
        return;
      }
      if (series?.upcoming) {
        setMoved((current) => ({ ...current, [item.id]: displayed }));
        setSeriesQuestion({ action: "edit", item, patch });
        return;
      }
    }
    await saveMove(item, patch, "this", displayed);
  }

  async function remove(item: CalendarItem, scope: SeriesScope) {
    setBusy(true);
    try {
      if (scope === "later")
        await deleteSeriesFromHere(orgSlug, CALENDAR_MODULE[item.kind], item.recordId);
      else await service.delete(CALENDAR_MODULE[item.kind], [item.recordId]);
      setNotice({ tone: "success", text: t("modules.calendar.deleted", { title: titleOf(item) }) });
    } catch (error) {
      setNotice({ tone: "error", text: failure(error) });
    } finally {
      setBusy(false);
      setDeleting(null);
      setSeriesQuestion(null);
      setOpened(null);
      await refresh();
    }
  }
  async function askDelete(item: CalendarItem) {
    setOpened(null);
    let later = false;
    if (item.recurring) {
      try {
        const series = await fetchSeries(orgSlug, CALENDAR_MODULE[item.kind], item.recordId);
        later = Boolean(series?.upcoming);
      } catch {
        // Without the answer nobody would be asked whether the later occurrences go too.
        setNotice({ tone: "error", text: t("records.series.unknownChange") });
        return;
      }
    }
    if (later) setSeriesQuestion({ action: "delete", item });
    else setDeleting(item);
  }
  async function complete(item: CalendarItem) {
    if (item.kind === "appointment") return changeAppointment(item, "complete");
    setOpened(null);
    if (item.kind === "call") {
      // Completing a call asks for its duration and outcome: the call's own form does that.
      router.push(
        `${moduleRecordEditPath(orgSlug, CALENDAR_TAB.call, item.recordId)}?intent=complete`,
      );
      return;
    }
    try {
      await service.update(CALENDAR_MODULE[item.kind], item.recordId, { Status: "Completed" });
      setNotice({
        tone: "success",
        text: t("modules.calendar.completed", { title: titleOf(item) }),
      });
    } catch (error) {
      setNotice({ tone: "error", text: failure(error) });
    }
    await refresh();
  }

  const calendarName = mine ? t("modules.calendar.myCalendar") : t("modules.calendar.allUsers");
  const viewName = t(`modules.calendar.viewNames.${view}`);
  const weekdayNames = useWeekdayNames();
  const allDayCount = shown.filter(
    (item) => item.allDay && item.start < `${range.end}T00:00` && item.end > `${range.start}T00:00`,
  ).length;
  const overdueCount = overdue.data?.length ?? 0;
  const containsToday =
    view === "month"
      ? date.slice(0, 7) === today.slice(0, 7)
      : today >= range.start && today < range.end;
  const workingHours = {
    days: preferences.workDays,
    daysOff: new Set(holidays.map((holiday) => holiday.date)),
    start: minuteOfTime(preferences.workStart),
    end: preferences.workEnd === "24:00" ? 1440 : minuteOfTime(preferences.workEnd),
  };
  const holidayOf = (day: string) => holidays.find((holiday) => holiday.date === day)?.name;
  const dayHoliday = view === "day" ? holidayOf(date) : undefined;
  const showOverdue =
    !items.isPending && overdueCount > 0 && (view === "day" || (view === "week" && containsToday));
  const overdueButton = showOverdue && (
    <button
      ref={overdueRef}
      type="button"
      className="calendar-overdue"
      aria-expanded={overdueOpen}
      onClick={() => setOverdueOpen((open) => !open)}
    >
      {view === "week" && (
        <span aria-hidden className="calendar-overdue-icon">
          !
        </span>
      )}
      <span className="truncate">
        {overdueCount > OVERDUE_SHOWN
          ? t("modules.calendar.overdueMore")
          : t("modules.calendar.overdueActivities", { count: overdueCount })}
      </span>
    </button>
  );
  const compactDate = { day: "2-digit", month: "short", year: "numeric" } as const;
  const gridProps = {
    date,
    events: [...shown, ...times.blocks.map((entry) => entry.event)],
    weekStartsOn,
    renderEvent,
    eventLabel,
    eventClassName,
    onEventClick: openItem,
    onMove: (event: CalendarEvent, change: CalendarMove) => void move(event, change),
    onSelect: select,
    onDayClick: openDay,
  };
  const dayItems = dayList
    ? gridProps.events
        .filter(
          (item) => item.start.slice(0, 10) <= dayList.day && item.end > `${dayList.day}T00:00`,
        )
        .sort((a, b) => Number(!!b.allDay) - Number(!!a.allDay) || a.start.localeCompare(b.start))
    : [];

  return (
    <div className="calendar-screen">
      {panelOpen && (
        <aside
          id="calendar-sidebar"
          aria-label={t("modules.calendar.calendars")}
          className="calendar-sidebar"
          style={{ "--calendar-sidebar-width": `${sidebarWidth}px` } as CSSProperties}
        >
          <div className="calendar-sidebar-controls">
            <div className="calendar-sidebar-header">
              <h2 className="font-semibold">{t("modules.calendar.calendar")}</h2>
              <Button
                ref={hidePanelRef}
                variant="railIcon"
                size="compact"
                aria-label={t("modules.calendar.hidePanel")}
                aria-controls="calendar-sidebar"
                aria-expanded={true}
                onPress={() => togglePanel(false)}
              >
                <Icons.hideMenu className="size-4" aria-hidden />
              </Button>
            </div>
            <div className="calendar-sidebar-search">
              <TextField
                label={t("modules.calendar.searchCalendars")}
                variant="filter-search"
                size="fill"
                filterSearchWrapperClassName="relative"
                placeholder={t("modules.calendar.searchPlaceholder")}
                value={search}
                onChange={setSearch}
              />
            </div>
            {[
              { key: "mine", label: t("modules.calendar.myCalendar") },
              { key: "all", label: t("modules.calendar.allUsers") },
            ]
              .filter((item) => foldCase(item.label).includes(foldCase(search)))
              .map((item) => (
                <Button
                  key={item.key}
                  variant="ghost"
                  size="compact"
                  className="calendar-sidebar-choice"
                  aria-pressed={calendarName === item.label}
                  onPress={() => update({ mine: item.key === "mine" })}
                >
                  {item.label}
                </Button>
              ))}
          </div>
          <div className="calendar-mini">
            <MonthPicker
              shown={miniDate}
              selected={date}
              today={today}
              weekStartsOn={weekStartsOn}
              markedDays={markedDays}
              onShow={setMiniDate}
              onSelect={selectDate}
            />
          </div>
          <CalendarSidebarResizeHandle
            width={sidebarWidth}
            onDraft={setDraftSidebarWidth}
            onResize={(next) => setStoredSidebarWidth(clampSidebarWidth(next))}
          />
        </aside>
      )}
      <section aria-label={t("modules.calendar.calendarSchedule")} className="calendar-schedule">
        <div className="calendar-toolbar">
          <div className="calendar-toolbar-start">
            {!panelOpen && (
              <Button
                ref={showPanelRef}
                variant="icon"
                size="compact"
                aria-label={t("modules.calendar.showPanel")}
                aria-controls="calendar-sidebar"
                aria-expanded={false}
                onPress={() => togglePanel(true)}
              >
                <Icons.showMenu className="size-4" aria-hidden />
              </Button>
            )}
            <h2 className="truncate text-base font-semibold">{calendarName}</h2>
          </div>
          <fieldset
            aria-label={t("modules.calendar.calendarView")}
            className="calendar-view-switch"
          >
            {(["day", "week", "month"] as const).map((value) => (
              <Button
                key={value}
                variant="ghost"
                size="sm"
                aria-pressed={view === value}
                onPress={() => chooseView(value)}
              >
                {t(`modules.calendar.${value}`)}
              </Button>
            ))}
          </fieldset>
          <div className="calendar-toolbar-end">
            <MenuTrigger>
              <Button size="toolbar">
                {t("modules.calendar.create")}
                <Icons.recordFormCaret className="ml-2 w-2" aria-hidden />
              </Button>
              <Menu
                aria-label={t("modules.calendar.createMenu")}
                onAction={(key) => {
                  if (key === "Meetings")
                    setDraft(
                      date === today
                        ? {}
                        : selectionValues(
                            {
                              allDay: false,
                              start: `${date}T${preferences.workStart}`,
                              end: `${date}T${String(Math.min(23, Number(preferences.workStart.slice(0, 2)) + 1)).padStart(2, "0")}${preferences.workStart.slice(2)}`,
                            },
                            timeZone,
                          ),
                    );
                  else if (key === "unavailable")
                    setMarking({
                      allDay: false,
                      start: `${date}T${preferences.workStart}`,
                      end: `${date}T${String(Math.min(23, Number(preferences.workStart.slice(0, 2)) + 1)).padStart(2, "0")}${preferences.workStart.slice(2)}`,
                    });
                  else if (key === "appointment")
                    setBooking(
                      date === today
                        ? {}
                        : { start: new Date(wallInstant(`${date}T12:00`, timeZone)).toISOString() },
                    );
                  else router.push(moduleCreatePath(orgSlug, String(key)));
                }}
              >
                <MenuItem id="Meetings">{t("shell.meeting")}</MenuItem>
                <MenuItem id="Calls">{t("shell.call")}</MenuItem>
                <MenuItem id="appointment" isDisabled={!mayBook}>
                  {t("shell.appointment")}
                </MenuItem>
                <MenuItem id="unavailable">{t("modules.calendar.markUnavailable")}</MenuItem>
              </Menu>
            </MenuTrigger>
            <MenuTrigger>
              <Button variant="secondary" size="toolbar" className="calendar-options">
                {t("modules.calendar.options")}
                <Icons.recordFormCaret className="ml-2 w-2" aria-hidden />
              </Button>
              <Menu
                aria-label={t("modules.calendar.options")}
                onAction={(key) => {
                  if (key === "import") setImportOpen(true);
                  else if (key === "export") void exportCalendar();
                  else if (key === "preferences") setSettingsOpen(true);
                  else router.push(`/crm/${orgSlug}/settings/calendar-booking`);
                }}
              >
                {canImport && <MenuItem id="import">{t("modules.calendar.import")}</MenuItem>}
                <MenuItem id="export">{t("modules.calendar.export")}</MenuItem>
                <MenuItem id="preferences">{t("modules.calendar.settings")}</MenuItem>
                <MenuItem id="booking">{t("shell.calendar-booking")}</MenuItem>
              </Menu>
            </MenuTrigger>
          </div>
        </div>
        <div className="calendar-date-strip">
          <CalendarDatePicker
            view={view}
            date={date}
            today={today}
            weekStartsOn={weekStartsOn}
            onSelect={selectDate}
          />
          <span className="text-lg font-normal" data-calendar-title={view}>
            {view === "week" ? (
              <>
                <DateTitle day={range.start} options={compactDate} />
                {" – "}
                <DateTitle day={addDays(range.end, -1)} options={compactDate} />
              </>
            ) : (
              <DateTitle
                day={date}
                options={
                  view === "month"
                    ? { month: "long", year: "numeric" }
                    : { ...compactDate, day: "numeric", weekday: "long" }
                }
              />
            )}
          </span>
          {dayHoliday && <span className="truncate text-sm text-text-muted">{dayHoliday}</span>}
          <div className="calendar-date-navigation">
            {!containsToday && (
              <Button
                variant="secondary"
                size="sm"
                onPress={() => selectDate(zonedDay(new Date(), timeZone))}
              >
                {t("modules.calendar.today")}
              </Button>
            )}
            <Button
              variant="secondary"
              size="compact"
              className="calendar-date-button"
              aria-label={t("modules.calendar.previousView", { view: viewName })}
              onPress={() => selectDate(shiftDate(date, view, -1))}
            >
              ←
            </Button>
            <Button
              variant="secondary"
              size="compact"
              className="calendar-date-button"
              aria-label={t("modules.calendar.nextView", { view: viewName })}
              onPress={() => selectDate(shiftDate(date, view, 1))}
            >
              →
            </Button>
          </div>
        </div>
        {notice && (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            className={`calendar-notice calendar-notice--${notice.tone} mx-4 mt-2 flex items-center gap-3 rounded px-3 py-2 text-sm`}
          >
            <span>{notice.text}</span>
            {notice.undo && (
              <Button variant="secondary" size="sm" onPress={notice.undo}>
                {t("modules.calendar.undo")}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              aria-label={t("modules.calendar.close")}
              onPress={() => setNotice(null)}
            >
              <Icons.close aria-hidden className="size-4" />
            </Button>
          </div>
        )}
        {items.isPending && (
          <p role="status" className="sr-only">
            {t("modules.calendar.loading")}
          </p>
        )}
        {items.isError ? (
          <div role="alert" className="p-4">
            {t("modules.calendar.error")}{" "}
            <Button variant="secondary" onPress={() => void items.refetch()}>
              {t("modules.calendar.retry")}
            </Button>
          </div>
        ) : (
          <>
            {items.data?.length === 0 && (
              <p role="status" className="sr-only">
                {t("modules.calendar.noEvents")}
              </p>
            )}
            <div className="calendar-grid" inert={items.isPending}>
              {view === "month" ? (
                <CalendarMonthGrid
                  {...gridProps}
                  events={items.isPending ? [] : gridProps.events}
                  renderEvent={renderMonthEvent}
                  today={today}
                  weekdayNames={weekdayNames}
                  dayNote={holidayOf}
                  onMoreClick={(day, target) => setDayList({ day, ref: { current: target } })}
                />
              ) : (
                <CalendarTimeGrid
                  key={view}
                  {...gridProps}
                  events={items.isPending ? [] : gridProps.events}
                  view={view}
                  now={items.isPending ? undefined : nowWall}
                  nowLabel={clock(nowWall.slice(11))}
                  workingHours={workingHours}
                  allDayLabel={t("modules.calendar.allDayCount", { count: allDayCount })}
                  canResize={(event) => itemOf(event)?.kind === "meeting" && !event.allDay}
                  overdue={overdueButton}
                  scrollToMinute={8 * 60}
                  dayLabel={(value) => {
                    const day = `${weekdayNames[weekdayOf(value)]?.toLocaleUpperCase(locale)} ${value.slice(8)}`;
                    const name = holidayOf(value);
                    return name ? t("modules.calendar.holiday", { day, name }) : day;
                  }}
                  dayNote={holidayOf}
                  timeLabel={(minute) => clock(`${String(minute / 60).padStart(2, "0")}:00`)}
                />
              )}
            </div>
          </>
        )}
      </section>
      {showOverdue && (
        <Popover
          triggerRef={overdueRef}
          isOpen={overdueOpen}
          onOpenChange={setOverdueOpen}
          placement="bottom start"
          title={t("modules.calendar.overdueActivities", { count: overdueCount })}
        >
          <ul className="max-h-80 w-96 overflow-auto">
            {(overdue.data ?? []).slice(0, OVERDUE_SHOWN).map((item) => {
              const Icon = KIND_ICON[item.kind];
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-bg"
                    onClick={() => {
                      setOverdueOpen(false);
                      if (overdueRef.current) openItem(item, overdueRef.current);
                    }}
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    <span className="truncate font-semibold">{titleOf(item)}</span>
                    <span className="ml-auto shrink-0 text-xs text-danger">{whenOf(item)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Popover>
      )}
      {opened && (
        <Popover
          triggerRef={opened.ref as RefObject<HTMLElement>}
          isOpen
          onOpenChange={(open) => {
            if (!open) setOpened(null);
          }}
          placement="bottom start"
          title={titleOf(opened.item)}
        >
          <div className="flex w-72 flex-col gap-2 text-sm">
            <p className="flex items-center gap-2 text-text-muted">
              {(() => {
                const Icon = KIND_ICON[opened.item.kind];
                return <Icon aria-hidden className="size-4" />;
              })()}
              {kindLabel(opened.item.kind)}
            </p>
            <p className={opened.item.overdue ? "text-danger" : undefined}>{whenOf(opened.item)}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                variant="primary"
                size="sm"
                onPress={() =>
                  router.push(
                    moduleRecordPath(orgSlug, CALENDAR_TAB[opened.item.kind], opened.item.recordId),
                  )
                }
              >
                {t("modules.calendar.open")}
              </Button>
              {!opened.item.readOnly && (
                <Button
                  variant="secondary"
                  size="sm"
                  onPress={() =>
                    router.push(
                      moduleRecordEditPath(
                        orgSlug,
                        CALENDAR_TAB[opened.item.kind],
                        opened.item.recordId,
                      ),
                    )
                  }
                >
                  {t("modules.calendar.edit")}
                </Button>
              )}
              {opened.item.kind !== "meeting" && !opened.item.done && !opened.item.locked && (
                <Button variant="secondary" size="sm" onPress={() => void complete(opened.item)}>
                  {t("modules.calendar.complete")}
                </Button>
              )}
              {!opened.item.locked && (
                <Button variant="danger" size="sm" onPress={() => void askDelete(opened.item)}>
                  {t("modules.calendar.delete")}
                </Button>
              )}
            </div>
          </div>
        </Popover>
      )}
      {dayList && (
        <Popover
          triggerRef={dayList.ref as RefObject<HTMLElement>}
          isOpen
          onOpenChange={(open) => {
            if (!open) setDayList(null);
          }}
          title={t("modules.calendar.dayItems", {
            day: dayName(dayList.day, { day: "numeric", month: "long", weekday: "long" }),
          })}
        >
          <ul className="max-h-80 w-80 overflow-auto">
            {dayItems.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-label={eventLabel(item)}
                  className={`calendar-item mb-1 block w-full rounded-sm px-2 py-1 text-left text-xs ${eventClassName(item)}`}
                  onClick={(event) => {
                    const target = dayList.ref.current ?? event.currentTarget;
                    setDayList(null);
                    openItem(item, target);
                  }}
                >
                  {renderEvent(item)}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}
      {picked && (
        <Menu
          aria-label={t("modules.calendar.createMenu")}
          placement="bottom"
          anchor={{ ref: picked.ref, onClose: () => setPicked(null) }}
          onAction={(key) => {
            if (key === "meeting") setDraft(picked.values);
            else if (key === "appointment") setBooking({ start: picked.values.Start_DateTime });
            else if (key === "unavailable") setMarking(spanOf(picked.values, timeZone));
            else setCallStart(picked.values.Start_DateTime);
          }}
        >
          <MenuItem id="meeting">{t("modules.calendar.newMeeting")}</MenuItem>
          <MenuItem id="call">{t("records.calls.schedule")}</MenuItem>
          <MenuItem id="appointment" isDisabled={!mayBook}>
            {t("modules.calendar.newAppointment")}
          </MenuItem>
          <MenuItem id="unavailable">{t("modules.calendar.markUnavailable")}</MenuItem>
        </Menu>
      )}
      {marking && (
        <UnavailableDialog
          orgSlug={orgSlug}
          span={marking}
          timeZone={timeZone}
          onClose={() => setMarking(null)}
          onSaved={() => {
            setNotice({ tone: "success", text: t("modules.calendar.unavailability.saved") });
            void times.refresh();
          }}
        />
      )}
      {block && (
        <UnavailabilityDetails
          orgSlug={orgSlug}
          block={block}
          own={block.entry.userId === userId}
          onClose={() => setBlockId(null)}
          onRemoved={() => {
            setNotice({ tone: "success", text: t("modules.calendar.unavailability.removed") });
            void times.refresh();
          }}
        />
      )}
      {callStart && (
        <CallCreateDialog
          orgSlug={orgSlug}
          currentUserId={userId}
          mode="schedule"
          start={callStart}
          onClose={() => setCallStart(null)}
          onCreated={() => void refresh()}
        />
      )}
      {draft && (
        <MeetingInformationDialog
          orgSlug={orgSlug}
          currentUserId={userId}
          initialValues={draft}
          onClose={() => setDraft(null)}
          onCreated={() => void refresh()}
        />
      )}
      {booking && (
        <AppointmentInformationDialog
          orgSlug={orgSlug}
          currentUserId={userId}
          initialValues={booking.start ? { Appointment_Start_Time: booking.start } : undefined}
          onClose={() => setBooking(null)}
          onCreated={() => void refresh()}
        />
      )}
      {changing && (
        <AppointmentDialog
          {...changing}
          onClose={() => {
            setChanging(null);
            void refresh();
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          isOpen
          title={t("modules.calendar.deleteTitle", { title: titleOf(deleting) })}
          message={t("modules.calendar.deleteMessage")}
          details={<DeleteNote module={CALENDAR_MODULE[deleting.kind]} ids={[deleting.recordId]} />}
          confirmLabel={t("modules.calendar.delete")}
          cancelLabel={t("modules.calendar.cancel")}
          tone="danger"
          busy={busy}
          onConfirm={() => remove(deleting, "this")}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
        />
      )}
      {seriesQuestion && (
        <SeriesScopeDialog
          action={seriesQuestion.action}
          busy={busy}
          onCancel={() => {
            setSeriesQuestion(null);
            setMoved({});
          }}
          onChoose={(scope) => {
            const question = seriesQuestion;
            setSeriesQuestion(null);
            if (question.action === "delete") void remove(question.item, scope);
            else void saveMove(question.item, question.patch, scope);
          }}
        />
      )}
      <CalendarImportDialog
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => void refresh()}
        service={service}
        ownerId={userId}
        timeZone={timeZone}
        seriesTimeZone={seriesTimeZone}
      />
      {settingsOpen && (
        <CalendarSettingsDialog
          value={{ ...preferences, kinds: location.kinds }}
          shownKinds={shownKinds}
          businessHours={businessHours}
          onCancel={() => setSettingsOpen(false)}
          onSave={async (next) => {
            const result = await saveCalendarPreferencesAction(orgSlug, next);
            if (result.status !== "success")
              return result.status === "error" ? result.message : null;
            setPreferences(next);
            if (next.kinds) update({ kinds: next.kinds });
            setSettingsOpen(false);
            setNotice({ tone: "success", text: t("modules.calendar.settingsSaved") });
            return null;
          }}
        />
      )}
    </div>
  );
}

function CalendarSettingsDialog({
  value,
  shownKinds,
  businessHours,
  onSave,
  onCancel,
}: {
  value: CalendarPreferences;
  /** The activities this person may see. */
  shownKinds: readonly CalendarKind[];
  businessHours: WorkWeek | null;
  onSave: (value: CalendarPreferences) => Promise<string | null>;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-overlay/50 p-8">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("modules.calendar.settings")}
        className="flex w-full max-w-md flex-col gap-4 rounded-lg bg-surface p-6 shadow-lg"
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!isWorkWeek(draft)) {
            setError(t("modules.calendar.settingsInvalid"));
            return;
          }
          setSaving(true);
          setError(await onSave(draft));
          setSaving(false);
        }}
      >
        <h2 className="text-xl font-semibold">{t("modules.calendar.settings")}</h2>
        <label className="flex flex-col gap-1 text-sm">
          {t("modules.calendar.defaultView")}
          <select
            className="rounded border border-border bg-surface px-2 py-1"
            value={draft.defaultView}
            onChange={(event) =>
              setDraft({ ...draft, defaultView: event.target.value as CalendarView })
            }
          >
            {CALENDAR_VIEWS.map((view) => (
              <option key={view} value={view}>
                {t(`modules.calendar.${view}`)}
              </option>
            ))}
          </select>
        </label>
        <WorkWeekFields value={draft} onChange={setDraft} />
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1">{t("modules.calendar.activityTypes")}</legend>
          {shownKinds.map((kind) => (
            <label key={kind} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={draft.kinds?.includes(kind) ?? true}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    kinds: CALENDAR_KINDS.filter((one) =>
                      one === kind
                        ? event.target.checked
                        : (draft.kinds ?? CALENDAR_KINDS).includes(one),
                    ),
                  })
                }
              />
              {t(`modules.calendar.kindsPlural.${kind}`)}
            </label>
          ))}
        </fieldset>
        {businessHours && (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onPress={() => setDraft({ ...draft, ...businessHours })}
          >
            {t("modules.calendar.useBusinessHours")}
          </Button>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onCancel}>
            {t("modules.calendar.cancel")}
          </Button>
          <Button type="submit" isDisabled={saving}>
            {t("modules.calendar.save")}
          </Button>
        </div>
      </form>
    </div>
  );
}
