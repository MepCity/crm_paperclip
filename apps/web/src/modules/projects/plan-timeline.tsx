"use client";

import { addDays, formatDate, zonedDay } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { TASK_START } from "@crm/core/records/projects";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  nextWindow,
  periodStart,
  spanOnScale,
  type TimelineUnit,
  timelineScale,
} from "@/components/records/presentations/timeline-scale";
import "@/components/records/presentations/timeline-view.css";
import { useSavedSettings } from "@/components/records/presentations/use-saved-settings";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useUpdateRecord } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import type { PlanViewProps } from "./plan-card";
import { type Edge, movedAlong, movedDays, type PlanTask, planGroups } from "./plan-model";
import { useChangeFailed, useRefreshProject } from "./use-plan";

const UNITS = ["day", "week", "month"] as const satisfies readonly TimelineUnit[];
const ROW = 38;
/** The wait after the last key before the days are stored, so that ten presses are one change. */
const KEY_WAIT = 700;
type Shift = { id: string; edge: Edge; steps: number };
type Row = { kind: "group"; milestone: RecordData | null } | { kind: "task"; task: PlanTask };

/**
 * The plan on a calendar: a bar for every task, a line from each task to those that wait for it
 * and a mark on the day of a milestone. Bars move by pointer, by arrow keys and in the form.
 */
export function PlanTimeline({
  project,
  tasks,
  milestones,
  rights,
  taskHref,
  onEditTask,
  refetchTasks,
}: PlanViewProps) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const update = useUpdateRecord("Tasks");
  const refresh = useRefreshProject(project.id);
  const failed = useChangeFailed();
  const hintId = useId();
  const [settings, changeSettings] = useSavedSettings<{ unit: TimelineUnit }>("projects.timeline", {
    unit: "week",
  });
  const unit = UNITS.find((item) => item === settings.unit) ?? "week";
  const today = zonedDay(Date.now(), format.timeZone);
  const [position, setPosition] = useState<string | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [said, setSaid] = useState("");
  const track = useRef<HTMLDivElement>(null);
  const waiting = useRef<{ shift: Shift; timer: ReturnType<typeof setTimeout> } | null>(null);
  const saving = useRef(false);
  useEffect(() => () => clearTimeout(waiting.current?.timer), []);

  const starts = tasks.flatMap(({ days }) => (days ? [days.start] : [])).sort();
  const first = starts[0] ?? String(project.fields.Start_Date ?? today).slice(0, 10);
  const from = periodStart(position ?? first, unit, 0, 1);
  const scale = timelineScale(from, unit, () => true, 1);
  const width = scale.days.length;
  const share = (days: number) => `${(days / width) * 100}%`;
  const shown = (day: string) => formatDate(day, format);

  const daysOf = (task: PlanTask) =>
    task.days && shift?.id === task.id ? movedDays(task.days, shift.edge, shift.steps) : task.days;

  const save = async (task: PlanTask, { edge, steps }: Shift) => {
    if (!task.days || saving.current) return setShift(null);
    const next = movedDays(task.days, edge, steps);
    if (next.start === task.days.start && next.end === task.days.end) return setShift(null);
    saving.current = true;
    try {
      const { record } = task;
      await update.mutateAsync({
        id: task.id,
        input: {
          // A task with one date keeps one date while it moves as a whole.
          ...(record.fields[TASK_START] || edge !== "both" ? { [TASK_START]: next.start } : {}),
          ...(record.fields.Due_Date || edge !== "both" ? { Due_Date: next.end } : {}),
        },
      });
      const along = movedAlong(tasks, await refetchTasks(), task.id);
      setSaid(
        [
          t("projects.plan.moved", {
            name: task.subject,
            start: shown(next.start),
            end: shown(next.end),
          }),
          ...(along ? [t("projects.plan.movedAlong", { count: along })] : []),
        ].join(" "),
      );
      refresh();
    } catch (error) {
      failed(error);
    } finally {
      saving.current = false;
      setShift(null);
    }
  };

  const drag = (event: PointerEvent<HTMLElement>, task: PlanTask, edge: Edge) => {
    if (event.button !== 0 || saving.current) return;
    event.stopPropagation();
    const dayWidth = (track.current?.getBoundingClientRect().width ?? 0) / width;
    if (!dayWidth) return;
    const origin = event.clientX;
    let current: Shift = { id: task.id, edge, steps: 0 };
    const move = (next: globalThis.PointerEvent) => {
      current = { ...current, steps: Math.round((next.clientX - origin) / dayWidth) };
      setShift(current);
    };
    const stop = (keep: boolean) => () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", cancelled);
      if (keep) void save(task, current);
      else setShift(null);
    };
    const done = stop(true);
    const cancelled = stop(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", cancelled);
  };

  const store = (task: PlanTask) => {
    const pending = waiting.current;
    if (pending?.shift.id !== task.id) return;
    clearTimeout(pending.timer);
    waiting.current = null;
    void save(task, pending.shift);
  };
  const key = (event: KeyboardEvent, task: PlanTask) => {
    if (event.key === "Escape" && waiting.current) {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(waiting.current.timer);
      waiting.current = null;
      setShift(null);
      return;
    }
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step || saving.current || !task.days) return;
    event.preventDefault();
    const edge: Edge = event.shiftKey ? "end" : "both";
    const old = waiting.current;
    clearTimeout(old?.timer);
    // The other edge starts a new move; what was typed before belongs to the old one.
    const steps =
      old && old.shift.id === task.id && old.shift.edge === edge ? old.shift.steps + step : step;
    const next = { id: task.id, edge, steps };
    waiting.current = { shift: next, timer: setTimeout(() => store(task), KEY_WAIT) };
    setShift(next);
    const days = movedDays(task.days, edge, steps);
    setSaid(`${shown(days.start)} – ${shown(days.end)}`);
  };

  const rows: Row[] = planGroups(tasks, milestones).flatMap(({ milestone, tasks: own }) => [
    ...(milestones.length ? [{ kind: "group" as const, milestone }] : []),
    ...own.map((task) => ({ kind: "task" as const, task })),
  ]);
  const place = (days: { start: string; end: string }) => {
    const found = spanOnScale(scale, days.start, days.end);
    if ("side" in found)
      return found.side === "before" ? { from: 0, to: 0 } : { from: width, to: width };
    return found;
  };
  const rowOf = new Map(
    rows.flatMap((row, index) =>
      row.kind === "task" ? [[row.task.id, { index, task: row.task }]] : [],
    ),
  );
  const lines = rows.flatMap((row) => {
    if (row.kind !== "task") return [];
    const days = daysOf(row.task);
    const own = rowOf.get(row.task.id);
    if (!days || !own) return [];
    return row.task.after.flatMap((id) => {
      const before = rowOf.get(id);
      const beforeDays = before && daysOf(before.task);
      if (!before || !beforeDays) return [];
      const left = place(beforeDays).to;
      const right = place(days).from;
      if ((left === 0 && right === 0) || (left === width && right === width)) return [];
      return [
        {
          key: `${id}-${row.task.id}`,
          back: right < left,
          up: own.index < before.index,
          style: {
            left: share(Math.min(left, right)),
            width: share(Math.abs(right - left)),
            top: Math.min(own.index, before.index) * ROW + ROW / 2,
            height: Math.abs(own.index - before.index) * ROW,
          },
        },
      ];
    });
  });

  const period = (day: string) => {
    const date = new Date(`${day}T00:00:00Z`);
    const locale = language === "tr" ? "tr-TR" : "en-US";
    if (unit === "month")
      return new Intl.DateTimeFormat(locale, {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
    return unit === "day"
      ? `${shown(day).slice(0, 5)} ${new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(date)}`
      : shown(day);
  };

  return (
    <section aria-label={t("projects.plan.timeline")}>
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <Button
          variant="secondary"
          size="record"
          aria-label={t("records.timelineView.earlier")}
          onPress={() => setPosition(nextWindow(from, unit, -1, 1))}
        >
          ←
        </Button>
        <Button variant="secondary" size="record" onPress={() => setPosition(today)}>
          {t("dashboards.periods.today")}
        </Button>
        <Button
          variant="secondary"
          size="record"
          aria-label={t("records.timelineView.later")}
          onPress={() => setPosition(nextWindow(from, unit, 1, 1))}
        >
          →
        </Button>
        <select
          className={controlClass}
          aria-label={t("records.timelineView.unit")}
          value={unit}
          onChange={(event) => changeSettings({ unit: event.target.value as TimelineUnit })}
        >
          {UNITS.map((item) => (
            <option key={item} value={item}>
              {t(`reports.unit.${item}`)}
            </option>
          ))}
        </select>
        <p id={hintId} className="text-sm text-text-muted">
          {t("projects.plan.keys")}
        </p>
      </div>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      <div className="project-timeline">
        <div className="timeline-row timeline-head">
          <span className="timeline-name">{t("metadata.modules.Tasks.plural")}</span>
          <div className="timeline-lane" ref={track}>
            {scale.periods.map((item) => (
              <span
                key={item.from}
                className="timeline-period"
                data-today={
                  (item.from <= today && today < addDays(item.from, item.length)) || undefined
                }
                style={{ left: share(item.start), width: share(item.length) }}
              >
                {period(item.from)}
              </span>
            ))}
          </div>
        </div>
        <div className="project-timeline-body">
          <ul>
            {rows.map((row) => {
              if (row.kind === "group") {
                const due = row.milestone?.fields.Due_Date;
                const name = row.milestone
                  ? String(row.milestone.fields.Milestone_Name ?? "")
                  : t("projects.plan.noMilestone");
                const mark = typeof due === "string" ? spanOnScale(scale, due, due) : null;
                return (
                  <li key={row.milestone?.id ?? "none"} className="timeline-row project-lane-group">
                    <span className="timeline-name">{name}</span>
                    <span className="timeline-lane">
                      {mark && !("side" in mark) ? (
                        <span
                          role="img"
                          className="project-milestone"
                          aria-label={t("projects.plan.milestoneOn", {
                            name,
                            day: shown(String(due)),
                          })}
                          title={`${name}: ${shown(String(due))}`}
                          style={{ left: share(mark.from + 0.5) }}
                        />
                      ) : null}
                    </span>
                  </li>
                );
              }
              const { task } = row;
              const days = daysOf(task);
              const mayEdit = rights.mayEditTask(task.record);
              const span = days && spanOnScale(scale, days.start, days.end);
              const label = days
                ? t("projects.plan.bar", {
                    name: task.subject,
                    start: shown(days.start),
                    end: shown(days.end),
                  })
                : "";
              return (
                <li key={task.id} className="timeline-row">
                  <span className="timeline-name">
                    <Link href={taskHref(task.id)} variant="body">
                      {task.subject}
                    </Link>
                  </span>
                  <span className="timeline-lane">
                    {!days || !span ? (
                      <button
                        type="button"
                        className="timeline-jump"
                        disabled={!mayEdit}
                        onClick={() => onEditTask(task.record)}
                      >
                        {t("projects.plan.noDates")}
                      </button>
                    ) : "side" in span ? (
                      <button
                        type="button"
                        className="timeline-jump"
                        data-side={span.side}
                        aria-label={t("records.timelineView.jump", {
                          name: task.subject,
                          day: shown(days.start),
                        })}
                        onClick={() => setPosition(days.start)}
                      >
                        {span.side === "before" ? "←" : "→"} {shown(days.start)}
                      </button>
                    ) : (
                      <span
                        className="timeline-bar"
                        data-movable={mayEdit || undefined}
                        data-moving={shift?.id === task.id || undefined}
                        style={
                          {
                            left: share(span.from),
                            width: share(span.to - span.from),
                            "--timeline-color": task.done
                              ? "var(--color-success)"
                              : days.end < today
                                ? "var(--color-danger)"
                                : "var(--color-accent-blue)",
                          } as CSSProperties
                        }
                      >
                        <button
                          type="button"
                          className="project-bar"
                          aria-label={label}
                          aria-describedby={mayEdit ? hintId : undefined}
                          title={label}
                          onPointerDown={mayEdit ? (event) => drag(event, task, "both") : undefined}
                          onKeyDown={mayEdit ? (event) => key(event, task) : undefined}
                          onBlur={() => store(task)}
                          onDoubleClick={mayEdit ? () => onEditTask(task.record) : undefined}
                        >
                          {task.subject}
                        </button>
                        {mayEdit && !span.cutStart ? (
                          <span
                            aria-hidden
                            className="timeline-handle timeline-handle-start"
                            onPointerDown={(event) => drag(event, task, "start")}
                          />
                        ) : null}
                        {mayEdit && !span.cutEnd ? (
                          <span
                            aria-hidden
                            className="timeline-handle timeline-handle-end"
                            onPointerDown={(event) => drag(event, task, "end")}
                          />
                        ) : null}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <div aria-hidden className="project-lines">
            {scale.days.includes(today) ? (
              <span
                className="project-today"
                style={{ left: share(scale.days.indexOf(today) + 0.5) }}
              />
            ) : null}
            {lines.map((line) => (
              <span
                key={line.key}
                className="project-line"
                data-up={line.up || undefined}
                data-back={line.back || undefined}
                style={line.style}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
