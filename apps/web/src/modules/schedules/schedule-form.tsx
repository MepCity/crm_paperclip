"use client";

import { formatDateTime } from "@crm/core/format";
import type { FunctionRunSummary, ScheduleInput, StoredSchedule } from "@crm/core/functions/model";
import {
  nextOccurrence,
  ORDINALS,
  type Repeat,
  type Rhythm,
  repeatSchema,
  type ScheduleEnd,
} from "@crm/core/functions/recurrence";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { RunTable } from "@/modules/functions/runs";
import { NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { saveSchedule } from "./actions";
import { FREQUENCIES, type Frequency, frequencyOf } from "./frequency";

/** Monday first, as `Date.getDay` numbers. */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const UNITS = ["day", "week", "month", "year"] as const;
type Unit = (typeof UNITS)[number];
const PREVIEWED = 5;

/** Everything the form can hold; what the frequency does not use stays as it was. */
interface Draft {
  name: string;
  description: string;
  functionId: string;
  startDate: string | null;
  startTime: string;
  frequency: Frequency;
  every: number | null;
  unit: Unit;
  skipWeekend: boolean;
  days: readonly number[];
  ordinal: (typeof ORDINALS)[number];
  weekday: number;
  end: ScheduleEnd["kind"];
  count: number | null;
  endDate: string | null;
  active: boolean;
}

function draftOf(schedule: StoredSchedule | undefined): Draft {
  const repeat = schedule?.repeat;
  const end = schedule?.end;
  const unit = UNITS.find((known) => repeat?.kind === `custom_${known}`);
  return {
    name: schedule?.name ?? "",
    description: schedule?.description ?? "",
    functionId: schedule?.functionId ?? "",
    startDate: schedule?.startDate ?? null,
    startTime: schedule?.startTime ?? "09:00",
    frequency: repeat ? frequencyOf(repeat) : "once",
    every: repeat && "every" in repeat ? repeat.every : 1,
    unit: unit ?? "day",
    skipWeekend: repeat?.kind === "custom_day" && repeat.skipWeekend,
    days: repeat?.kind === "custom_week" ? repeat.days : [1],
    ordinal: repeat && "ordinal" in repeat ? repeat.ordinal : "first",
    weekday: repeat && "weekday" in repeat ? repeat.weekday : 1,
    end: end?.kind ?? "never",
    count: end?.kind === "after" ? end.count : 10,
    endDate: end?.kind === "on" ? end.date : null,
    active: schedule?.active ?? true,
  };
}

function repeatOf(draft: Draft): Repeat | null {
  const { frequency, every, unit, skipWeekend, days, ordinal, weekday } = draft;
  const parsed = repeatSchema.safeParse(
    frequency !== "custom"
      ? { kind: frequency, every }
      : unit === "day"
        ? { kind: "custom_day", every, skipWeekend }
        : unit === "week"
          ? { kind: "custom_week", every, days: [...days].sort() }
          : { kind: `custom_${unit}`, every, ordinal, weekday },
  );
  return parsed.success ? parsed.data : null;
}

/** The input once everything that is needed is filled in. */
function inputOf(draft: Draft): ScheduleInput | null {
  const { name, description, functionId, startDate, startTime, end, count, endDate, active } =
    draft;
  const repeat = repeatOf(draft);
  if (!name.trim() || !functionId || !startDate || !startTime || !repeat) return null;
  const last: ScheduleEnd | null =
    repeat.kind === "once" || end === "never"
      ? { kind: "never" }
      : end === "after"
        ? count && count > 0
          ? { kind: "after", count }
          : null
        : endDate
          ? { kind: "on", date: endDate }
          : null;
  if (!last) return null;
  return { name, description, functionId, startDate, startTime, repeat, end: last, active };
}

function upcoming(rhythm: Rhythm, now: Date, timeZone: string): Date[] {
  const wanted = rhythm.end.kind === "after" ? Math.min(PREVIEWED, rhythm.end.count) : PREVIEWED;
  const times: Date[] = [];
  for (let from = now; times.length < wanted; ) {
    const next = nextOccurrence(rhythm, from, timeZone);
    if (!next) break;
    times.push(next);
    from = next;
  }
  return times;
}

/** The next times as the server will plan them, before the schedule is saved. */
function Preview({ input, timeZone }: { input: ScheduleInput; timeZone: string }) {
  const t = useUiTranslations();
  const format = useFormat();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  if (!now) return null;
  const times = upcoming(input, now, timeZone);
  return (
    <section aria-label={t("functions.schedule.next")}>
      <h3 className="text-md font-semibold text-text">{t("functions.schedule.next")}</h3>
      {times.length ? (
        <ul className="text-sm text-text">
          {times.map((at) => (
            <li key={at.getTime()}>{formatDateTime(at, { ...format, timeZone })}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-danger">{t("functions.schedule.nextNone")}</p>
      )}
    </section>
  );
}

export function ScheduleForm({
  orgSlug,
  schedule,
  functions,
  users,
  timeZone,
  runs,
}: {
  orgSlug: string;
  schedule?: StoredSchedule;
  /** Functions of the category "schedule". */
  functions: readonly Named[];
  users: readonly Named[];
  /** The organization's own zone, whatever the person works in. */
  timeZone: string;
  runs: readonly FunctionRunSummary[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const [draft, setDraft] = useState(() => draftOf(schedule));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<StoredSchedule> | null>(null);
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/schedules`;
  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });
  const input = inputOf(draft);
  const custom = draft.frequency === "custom";
  const weekday = (day: number) =>
    new Intl.DateTimeFormat(format.language ?? format.locale, {
      weekday: "long",
      timeZone: "UTC",
      // 3 January 2027 is a Sunday.
    }).format(new Date(Date.UTC(2027, 0, 3 + day)));
  const lateDay =
    ["monthly", "yearly"].includes(draft.frequency) && Number(draft.startDate?.slice(8)) > 28;
  const title = t(schedule ? "functions.schedule.editTitle" : "functions.schedule.createTitle");
  const place = (path: string) => {
    switch (path) {
      case "name":
        return t("functions.schedule.name");
      case "functionId":
        return t("functions.schedule.function");
      case "startDate":
      case "startTime":
        return t(`functions.schedule.${path}`);
      case "end.date":
        return t("functions.schedule.endDate");
      case "end.count":
        return t("functions.schedule.count");
      default:
        return path.startsWith("repeat") ? t("functions.schedule.repeat") : undefined;
    }
  };
  return (
    <section aria-label={title} className={panelClass}>
      {unsaved.dialog}
      <Link href={list}>{t("functions.schedule.back")}</Link>
      <h2 className="text-xl font-semibold text-text">{title}</h2>
      <Refusal result={result} place={place} />
      {result?.ok && !changed && (
        <p role="status" className="text-sm text-text">
          {t("functions.schedule.saved")}
        </p>
      )}
      <form
        className="max-w-2xl space-y-5"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!input) return;
          setBusy(true);
          const saved = await saveSchedule(orgSlug, input, schedule).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(saved);
          if (!saved.ok) return;
          if (schedule) {
            keep(draft);
            router.refresh();
            return;
          }
          await unsaved.settle();
          router.push(list);
        }}
      >
        <Labeled label={`${t("functions.schedule.name")} *`}>
          <input
            className={controlClass}
            maxLength={100}
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
          />
        </Labeled>
        <Labeled label={t("functions.description")}>
          <textarea
            className={controlClass}
            rows={2}
            maxLength={1000}
            value={draft.description}
            onChange={(event) => set({ description: event.target.value })}
          />
        </Labeled>
        <div className="space-y-1">
          <Choice
            label={`${t("functions.schedule.function")} *`}
            value={draft.functionId}
            options={[{ id: "", label: t("functions.chooseFunction") }, ...choices(functions)]}
            onChange={(functionId) => set({ functionId })}
          />
          <p className="text-sm text-text-muted">
            {functions.length
              ? t("functions.schedule.functionHint")
              : t("functions.noFunctions", { category: t("functions.categories.schedule") })}{" "}
            {!functions.length && (
              <Link href={`/crm/${orgSlug}/settings/functions`}>
                {t("functions.schedule.writeFunction")}
              </Link>
            )}
          </p>
        </div>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-md font-semibold text-text">
            {t("functions.schedule.start")}
          </legend>
          <div className="flex flex-wrap items-end gap-4">
            <DatePicker
              label={`${t("functions.schedule.startDate")} *`}
              value={draft.startDate}
              onChange={(startDate) => set({ startDate })}
            />
            <Labeled label={`${t("functions.schedule.startTime")} *`}>
              <input
                type="time"
                className={controlClass}
                value={draft.startTime}
                onChange={(event) => set({ startTime: event.target.value })}
              />
            </Labeled>
          </div>
          <p className="text-sm text-text-muted">
            {t("functions.schedule.zone", { zone: timeZone })}
          </p>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-1 text-md font-semibold text-text">
            {t("functions.schedule.repeat")}
          </legend>
          <Choice
            hideLabel
            label={t("functions.schedule.repeat")}
            value={draft.frequency}
            options={FREQUENCIES.map((id) => ({ id, label: t(`functions.schedule.kinds.${id}`) }))}
            onChange={(frequency) => set({ frequency, every: frequency === "hourly" ? 2 : 1 })}
          />
          {(draft.frequency === "hourly" || custom) && (
            <div className="flex flex-wrap items-end gap-3">
              <WholeNumber
                min={1}
                label={t("functions.schedule.every")}
                value={draft.every}
                onChange={(every) => set({ every })}
              />
              {custom ? (
                <Choice
                  hideLabel
                  label={t("functions.schedule.unit")}
                  value={draft.unit}
                  options={UNITS.map((id) => ({ id, label: t(`functions.schedule.units.${id}`) }))}
                  onChange={(unit) => set({ unit })}
                />
              ) : (
                <span className="pb-2 text-md text-text">
                  {t("functions.schedule.units.hours")}
                </span>
              )}
            </div>
          )}
          {custom && draft.unit === "day" && (
            <Checkbox
              label={t("functions.schedule.skipWeekend")}
              isSelected={draft.skipWeekend}
              onChange={(skipWeekend) => set({ skipWeekend })}
            />
          )}
          {custom && draft.unit === "week" && (
            <fieldset className="flex flex-wrap gap-4">
              <legend className="mb-1 text-sm text-text-muted">
                {t("functions.schedule.days")}
              </legend>
              {WEEK.map((day) => (
                <Checkbox
                  key={day}
                  label={weekday(day)}
                  isSelected={draft.days.includes(day)}
                  onChange={(on) =>
                    set({ days: on ? [...draft.days, day] : draft.days.filter((d) => d !== day) })
                  }
                />
              ))}
            </fieldset>
          )}
          {custom && (draft.unit === "month" || draft.unit === "year") && (
            <div className="flex flex-wrap items-end gap-3">
              <Choice
                label={t("functions.schedule.on")}
                value={draft.ordinal}
                options={ORDINALS.map((id) => ({
                  id,
                  label: t(`functions.schedule.ordinals.${id}`),
                }))}
                onChange={(ordinal) => set({ ordinal })}
              />
              <Choice
                label={t("functions.schedule.weekday")}
                value={String(draft.weekday)}
                options={WEEK.map((day) => ({ id: String(day), label: weekday(day) }))}
                onChange={(day) => set({ weekday: Number(day) })}
              />
            </div>
          )}
          {lateDay && <p className="text-sm text-text-muted">{t("functions.schedule.monthEnd")}</p>}
        </fieldset>
        {draft.frequency !== "once" && (
          <fieldset className="space-y-3">
            <legend className="mb-1 text-md font-semibold text-text">
              {t("functions.schedule.end")}
            </legend>
            <Choice
              hideLabel
              label={t("functions.schedule.end")}
              value={draft.end}
              options={(["never", "after", "on"] as const).map((id) => ({
                id,
                label: t(`functions.schedule.ends.${id}`),
              }))}
              onChange={(end) => set({ end })}
            />
            {draft.end === "after" && (
              <WholeNumber
                min={1}
                label={t("functions.schedule.count")}
                value={draft.count}
                onChange={(count) => set({ count })}
              />
            )}
            {draft.end === "on" && (
              <DatePicker
                label={t("functions.schedule.endDate")}
                value={draft.endDate}
                minValue={draft.startDate ?? undefined}
                onChange={(endDate) => set({ endDate })}
              />
            )}
          </fieldset>
        )}
        <Switch
          label={t("functions.schedule.activeLabel")}
          isSelected={draft.active}
          onChange={(active) => set({ active })}
        />
        <p className="text-sm text-text-muted">
          {schedule
            ? t("functions.schedule.owner", {
                name:
                  users.find(({ id }) => id === schedule.ownerId)?.name ?? t("functions.unknown"),
              })
            : t("functions.schedule.ownerNew")}{" "}
          {t("functions.schedule.missed")}
        </p>
        {input && <Preview input={input} timeZone={timeZone} />}
        <div className="flex gap-3">
          <Button type="submit" isPending={busy} isDisabled={!input}>
            {t("functions.save")}
          </Button>
          <Button variant="secondary" onPress={() => leaveOpenForms(() => router.push(list))}>
            {t("functions.cancel")}
          </Button>
        </div>
      </form>
      {schedule && (
        <section aria-label={t("functions.schedule.history")} className="space-y-3">
          <h3 className="text-lg font-semibold text-text">{t("functions.schedule.history")}</h3>
          <RunTable
            orgSlug={orgSlug}
            runs={runs}
            users={users}
            empty={t("functions.schedule.historyEmpty")}
          />
        </section>
      )}
    </section>
  );
}

const choices = (functions: readonly Named[]) =>
  functions.map(({ id, name }) => ({ id, label: name }));
