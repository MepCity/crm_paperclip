"use client";

import type { WorkCalendar } from "@crm/core";
import { formatDate, zonedDateTime, zonedDateTimeToInstant, zonedDay } from "@crm/core/format";
import type { FieldDefinition, ListQuery, ModuleApiName, RecordData } from "@crm/core/records";
import { TASK_START } from "@crm/core/records/projects";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { formatFieldValue } from "@/components/records/field-format";
import {
  RecordTableFooter,
  type RecordTableFooterProps,
} from "@/components/records/list/record-table-footer";
import { picklistColor } from "@/components/records/picklist-color";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { recordAllows, useModulePermission, useToolPermission } from "@/lib/access";
import { useRecordList, useUpdateRecord } from "@/lib/api/client/hooks";
import { usePageRenderTime } from "@/lib/api/client/page-hydration";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import {
  nearestShownDay,
  nextWindow,
  periodStart,
  shiftDay,
  spanOnScale,
  TIMELINE_UNITS,
  type TimelineUnit,
  timelineScale,
} from "./timeline-scale";
import { type TimelineSettings, TimelineSettingsDialog } from "./timeline-settings-dialog";
import { useSavedSettings } from "./use-saved-settings";
import "@/components/parts.css";

const STATE_COLORS = {
  completed: "var(--color-success)",
  active: "var(--color-accent-blue)",
  future: "var(--color-accent-yellow)",
} as const;
/** Dates the system writes; a span rather ends at a date people plan with. */
const SYSTEM_DATES = ["Created_Time", "Modified_Time", "Last_Activity_Time"];

export const isTimelineDate = (field: FieldDefinition) =>
  field.views.view && (field.dataType === "date" || field.dataType === "datetime");

/**
 * The dates a module starts with: from the first planned start to the first planned end. The start
 * of a task is only known in a project, so a list of tasks does not begin with it.
 */
export function defaultTimelineDates(fields: readonly FieldDefinition[]) {
  const dates = fields.filter(isTimelineDate).map((field) => field.apiName);
  const own = dates.filter((name) => !SYSTEM_DATES.includes(name));
  const start = own.find((name) => name.startsWith("Start_Date") && name !== TASK_START);
  const end = own.find((name) => name !== start && /end|due|clos|valid|expir|until/i.test(name));
  return {
    start:
      start && end ? start : dates.includes("Created_Time") ? "Created_Time" : (dates[0] ?? ""),
    end: end ?? own.find((name) => name !== start) ?? dates.at(-1) ?? "",
  };
}

export interface TimelineViewProps {
  module: ModuleApiName;
  label: string;
  /** Fields the reader may see, with translated labels. */
  fields: readonly FieldDefinition[];
  /** The page of the list: its view, filters, order and paging. */
  query: ListQuery;
  linkField: string;
  linkFieldLabel: string;
  recordHref: (id: string) => string;
  ownerNames: Readonly<Record<string, string>>;
  workCalendar?: WorkCalendar | undefined;
  footer: RecordTableFooterProps;
}

interface Plotted {
  record: RecordData;
  name: string;
  start: string;
  /** Null: the record has no end yet. */
  end: string | null;
}
type Edge = "start" | "end" | "both";

export function TimelineView({
  module,
  label,
  fields,
  query,
  linkField,
  linkFieldLabel,
  recordHref,
  ownerNames,
  workCalendar,
  footer,
}: TimelineViewProps) {
  const t = useUiTranslations();
  const { language } = useMetadataDisplayAdapter();
  const format = useFormat();
  const mayConfigure = useToolPermission("manageViews");
  const mayEdit = useModulePermission(module, "edit");
  const update = useUpdateRecord(module);
  const today = zonedDay(usePageRenderTime() ?? Date.now(), format.timeZone);
  const [settings, change] = useSavedSettings<TimelineSettings>(`list.timeline.${module}`, {
    ...defaultTimelineDates(fields),
    workingDaysOnly: false,
    colorBy: "",
    fields: [],
    groupBy: "",
    unit: "week",
  });
  const [configuring, setConfiguring] = useState(false);
  const [drag, setDrag] = useState<{ id: string; edge: Edge; steps: number } | null>(null);
  const track = useRef<HTMLDivElement>(null);

  const byName = new Map(fields.map((field) => [field.apiName, field]));
  const startField = byName.get(settings.start);
  const endField = byName.get(settings.end);
  const colorField = byName.get(settings.colorBy);
  const groupField = byName.get(settings.groupBy);
  const cardFields = settings.fields.flatMap((name) => byName.get(name) ?? []);
  const ownerField = fields.find((field) => field.dataType === "ownerlookup");
  const unit = TIMELINE_UNITS.find((item) => item === settings.unit) ?? "week";

  const weekStartsOn = workCalendar?.hours?.weekStartsOn ?? 1;
  const workDays = workCalendar?.hours?.workDays ?? [1, 2, 3, 4, 5];
  const holidays = new Set(workCalendar?.holidays.map((holiday) => holiday.date));
  const isShown = (day: string) =>
    !settings.workingDaysOnly ||
    (workDays.includes(new Date(`${day}T00:00:00Z`).getUTCDay()) && !holidays.has(day));

  // Today stands in the second period, so that what has just ended is still there.
  const [position, setPosition] = useState<string | null>(null);
  const from = position
    ? periodStart(position, unit, 0, weekStartsOn)
    : periodStart(today, unit, -1, weekStartsOn);
  const scale = timelineScale(from, unit, isShown, weekStartsOn);
  const width = scale.days.length || 1;

  const list = useRecordList(
    module,
    {
      ...query,
      fields: [
        ...new Set(
          [linkField, settings.start, settings.end, settings.colorBy, settings.groupBy]
            .concat(cardFields.map((field) => field.apiName))
            .concat(ownerField ? [ownerField.apiName, "Currency"] : [])
            .filter((name) => byName.has(name)),
        ),
      ],
    },
    { enabled: startField !== undefined },
  );

  const dayOf = (record: RecordData, field: FieldDefinition | undefined): string | null => {
    const value = field && record.fields[field.apiName];
    if (typeof value !== "string" || !value) return null;
    if (field?.dataType === "date") return value.slice(0, 10);
    const instant = Date.parse(value);
    return Number.isFinite(instant) ? zonedDay(instant, format.timeZone) : null;
  };
  const text = (record: RecordData, field: FieldDefinition): string => {
    const value = record.fields[field.apiName];
    if (value === null || value === undefined) return "";
    const shown = formatFieldValue(field, value, ownerNames, recordFormat(format, record.fields));
    if (shown.kind === "empty") return "";
    if (shown.kind === "link") return shown.link.text;
    return shown.kind === "audit" ? shown.name : shown.text;
  };

  const records = list.data?.records ?? [];
  const plotted = records.flatMap((record): Plotted[] => {
    const start = dayOf(record, startField);
    const end = dayOf(record, endField);
    if (!start || (end && end < start)) return [];
    return [{ record, start, end, name: String(record.fields[linkField] ?? "") || record.id }];
  });
  const hidden = records.length - plotted.length;

  const canChange = (record: RecordData, field: FieldDefinition | undefined) =>
    mayEdit &&
    recordAllows(record.$access, "edit") &&
    field?.views.edit === true &&
    !field.readOnly;

  /** The days of a record while one of its ends, or the whole bar, is moved by `steps`. */
  function moved({ start, end }: Plotted, edge: Edge, steps: number) {
    if (steps === 0) return { start, end };
    const next = {
      start: edge === "end" ? start : shiftDay(start, steps, isShown),
      end: edge === "start" || end === null ? end : shiftDay(end, steps, isShown),
    };
    if (next.end !== null && next.end < next.start)
      return edge === "start" ? { start: next.end, end: next.end } : { start, end: start };
    return next;
  }
  async function save(item: Plotted, edge: Edge, steps: number) {
    const next = moved(item, edge, steps);
    const stored = (field: FieldDefinition, day: string) => {
      if (field.dataType === "date") return day;
      // Only the day changes; the time of day stays.
      const { time } = zonedDateTime(
        Date.parse(String(item.record.fields[field.apiName])),
        format.timeZone,
      );
      return zonedDateTimeToInstant(day, time, format.timeZone)?.toISOString() ?? null;
    };
    const input = {
      ...(startField && next.start !== item.start
        ? { [startField.apiName]: stored(startField, next.start) }
        : {}),
      ...(endField && next.end && next.end !== item.end
        ? { [endField.apiName]: stored(endField, next.end) }
        : {}),
    };
    try {
      if (Object.keys(input).length > 0) {
        await update.mutateAsync({ id: item.record.id, input });
        await list.refetch();
      }
    } catch (error) {
      toast({
        variant: "danger",
        title: t("records.timelineView.moveFailed"),
        ...(error instanceof Error ? { message: error.message } : {}),
      });
    }
    setDrag(null);
  }
  function startDrag(event: PointerEvent<HTMLElement>, item: Plotted, edge: Edge) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const dayWidth = (track.current?.getBoundingClientRect().width ?? 0) / width;
    if (!dayWidth) return;
    const origin = event.clientX;
    let steps = 0;
    const onMove = (next: globalThis.PointerEvent) => {
      steps = Math.round((next.clientX - origin) / dayWidth);
      setDrag({ id: item.record.id, edge, steps });
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    const onUp = () => {
      stop();
      void save(item, edge, steps);
    };
    const onCancel = () => {
      stop();
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }
  function onHandleKey(event: KeyboardEvent, item: Plotted, edge: Edge) {
    const steps = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (steps === 0) return;
    event.preventDefault();
    void save(item, edge, steps);
  }

  const color = ({ record, start, end }: Plotted): string => {
    if (colorField) {
      const option = colorField.picklist?.find(
        (item) => item.storedValue === record.fields[colorField.apiName],
      );
      return picklistColor(option?.color) ?? "var(--color-text-muted)";
    }
    if (start > today) return STATE_COLORS.future;
    return end !== null && end < today ? STATE_COLORS.completed : STATE_COLORS.active;
  };
  const periodLabel = (day: string) => {
    if (unit === "month" || unit === "quarter") {
      const [year = "", month = "1"] = day.split("-");
      return unit === "quarter"
        ? t("reports.quarterLabel", { quarter: Math.ceil(Number(month) / 3), year })
        : new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-US", {
            month: "short",
            year: "numeric",
            timeZone: "UTC",
          }).format(new Date(`${day}T00:00:00Z`));
    }
    return formatDate(day, format);
  };
  const share = (days: number) => `${(days / width) * 100}%`;

  const groups = new Map<string, { label: string; items: Plotted[] }>();
  // Options in their own order; people and records without a value after them.
  for (const option of groupField?.picklist ?? [])
    groups.set(option.storedValue, { label: option.displayValue, items: [] });
  for (const item of plotted) {
    const value = groupField ? item.record.fields[groupField.apiName] : null;
    const key = value === null || value === undefined || value === "" ? "" : String(value);
    const group = groups.get(key) ?? {
      label: groupField
        ? key
          ? text(item.record, groupField)
          : t("records.kanban.unaccounted")
        : "",
      items: [],
    };
    group.items.push(item);
    groups.set(key, group);
  }

  const shownDay = (day: string) => nearestShownDay(day, isShown);
  const dayText = (day: string) =>
    `${formatDate(shownDay(day), format)}${isShown(day) ? "" : " *"}`;

  function row(item: Plotted) {
    const { record, name } = item;
    const moving = drag?.id === record.id ? drag : null;
    const { start, end } = moved(item, moving?.edge ?? "both", moving?.steps ?? 0);
    const place = spanOnScale(scale, shownDay(start), shownDay(end ?? start));
    const details = [
      `${startField?.label}: ${dayText(start)}`,
      end ? `${endField?.label}: ${dayText(end)}` : t("records.timelineView.noEnd"),
      ...cardFields.flatMap((field) => {
        const value = text(record, field);
        return value ? [`${field.label}: ${value}`] : [];
      }),
      ...(ownerField ? [`${ownerField.label}: ${text(record, ownerField)}`] : []),
    ];
    const editStart = canChange(record, startField);
    const editEnd = end !== null && canChange(record, endField);
    const mayMove = editStart && (end === null || editEnd);
    const handle = (edge: "start" | "end") => (
      <button
        type="button"
        className={`timeline-handle timeline-handle-${edge}`}
        aria-label={t(`records.timelineView.${edge === "start" ? "moveStart" : "moveEnd"}`, {
          name,
        })}
        onPointerDown={(event) => startDrag(event, item, edge)}
        onKeyDown={(event) => onHandleKey(event, item, edge)}
      />
    );
    return (
      <li key={record.id} className="timeline-row" aria-label={name}>
        <span className="timeline-name">
          <Link href={recordHref(record.id)} variant="body">
            {name}
          </Link>
        </span>
        <span className="timeline-lane">
          {"side" in place ? (
            <button
              type="button"
              className="timeline-jump"
              data-side={place.side}
              title={details.join("\n")}
              aria-label={t("records.timelineView.jump", { name, day: formatDate(start, format) })}
              onClick={() => setPosition(start)}
            >
              {place.side === "before" ? "←" : "→"} {formatDate(start, format)}
            </button>
          ) : (
            <span
              className="timeline-bar"
              data-open-end={end === null || undefined}
              data-moving={moving ? true : undefined}
              data-movable={mayMove || undefined}
              title={[name, ...details].join("\n")}
              style={
                {
                  left: share(place.from),
                  width: share(place.to - place.from),
                  "--timeline-color": color(item),
                } as CSSProperties
              }
              onPointerDown={mayMove ? (event) => startDrag(event, item, "both") : undefined}
            >
              {editStart && !place.cutStart ? handle("start") : null}
              <span className="timeline-text">
                {[name, ...cardFields.map((field) => text(record, field))]
                  .filter(Boolean)
                  .join(" · ")}
                {ownerField && text(record, ownerField) ? (
                  <span className="timeline-owner"> {initials(text(record, ownerField))}</span>
                ) : null}
              </span>
              {editEnd && !place.cutEnd ? handle("end") : null}
            </span>
          )}
        </span>
      </li>
    );
  }

  return (
    <section
      aria-label={t("records.timelineView.label", { module: label })}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-panel-border p-3 text-md">
        <Button
          variant="secondary"
          aria-label={t("records.timelineView.earlier")}
          onPress={() => setPosition(nextWindow(from, unit, -1, weekStartsOn))}
        >
          ←
        </Button>
        <Button variant="secondary" onPress={() => setPosition(null)}>
          {t("dashboards.periods.today")}
        </Button>
        <Button
          variant="secondary"
          aria-label={t("records.timelineView.later")}
          onPress={() => setPosition(nextWindow(from, unit, 1, weekStartsOn))}
        >
          →
        </Button>
        <select
          className={controlClass}
          aria-label={t("records.timelineView.unit")}
          value={unit}
          onChange={(event) => change({ unit: event.target.value as TimelineUnit })}
        >
          {TIMELINE_UNITS.map((item) => (
            <option key={item} value={item}>
              {t(`reports.unit.${item}`)}
            </option>
          ))}
        </select>
        <label className="inline-flex items-center gap-2">
          <span className="text-text-muted">{t("records.chart.groupBy")}</span>
          <select
            className={controlClass}
            value={groupField?.apiName ?? ""}
            onChange={(event) => change({ groupBy: event.target.value })}
          >
            <option value="">{t("records.kanban.none")}</option>
            {fields
              .filter(
                (field) => field.views.view && ["picklist", "ownerlookup"].includes(field.dataType),
              )
              .map((field) => (
                <option key={field.apiName} value={field.apiName}>
                  {field.label}
                </option>
              ))}
          </select>
        </label>
        <span className="flex-1" />
        {hidden > 0 ? (
          <span className="text-sm text-text-muted">
            {t("records.timelineView.notShown", { count: hidden })}
          </span>
        ) : null}
        {mayConfigure ? (
          <Button
            variant="ghost"
            aria-label={t("records.timelineView.settings")}
            onPress={() => setConfiguring(true)}
          >
            <Icons.boardEdit aria-hidden className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
      <div className="timeline-scroll" aria-busy={list.isLoading || undefined}>
        <div className="timeline-row timeline-head">
          <span className="timeline-name font-semibold">{linkFieldLabel}</span>
          <div className="timeline-lane" ref={track}>
            {scale.periods.map((period) => {
              const days = scale.days.slice(period.start, period.start + period.length);
              const inPeriod = (day: string | null) => day !== null && days.includes(shownDay(day));
              return (
                <span
                  key={period.from}
                  className="timeline-period"
                  data-today={days.includes(shownDay(today)) || undefined}
                  title={t("records.timelineView.periodCounts", {
                    started: plotted.filter((item) => inPeriod(item.start)).length,
                    ended: plotted.filter((item) => inPeriod(item.end)).length,
                  })}
                  style={{ left: share(period.start), width: share(period.length) }}
                >
                  {periodLabel(period.from)}
                </span>
              );
            })}
          </div>
        </div>
        {[...groups].map(([key, group]) =>
          group.items.length ? (
            <section key={key} aria-label={group.label || label}>
              {groupField ? (
                <h3 className="timeline-group">
                  {group.label} ({group.items.length})
                </h3>
              ) : null}
              <ul>{group.items.map(row)}</ul>
            </section>
          ) : null,
        )}
        {list.isSuccess && plotted.length === 0 ? (
          <p className="p-6 text-center text-sm text-text-empty">
            {t("records.timelineView.empty")}
          </p>
        ) : null}
      </div>
      <RecordTableFooter {...footer} />
      {configuring ? (
        <TimelineSettingsDialog
          fields={fields}
          linkField={linkField}
          linkFieldLabel={linkFieldLabel}
          initial={settings}
          onSave={(next) => {
            change(next);
            setConfiguring(false);
          }}
          onCancel={() => setConfiguring(false)}
        />
      ) : null}
    </section>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("");
