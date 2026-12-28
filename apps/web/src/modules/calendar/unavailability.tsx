"use client";

import type { Unavailability } from "@crm/core/calendar/unavailability";
import { formatDate, formatDateTime } from "@crm/core/format";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { addDays } from "@/components/calendar/calendar-date";
import type { CalendarEvent } from "@/components/calendar/layout-timed-events";
import { DateTimeInput } from "@/components/records/form/datetime-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TextArea } from "@/components/ui/text-area";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { useFormat } from "@/lib/format-context";
import { wallInstant, wallTime } from "./calendar-model";

/**
 * "Mark as unavailable" (DAVRANISLAR §10): a member blocks a period with a comment; colleagues see
 * the block in the calendar. Only the owner of a block removes it.
 */
const PATH = "/crm/v2.2/calendar/unavailability";

/** Wall times in the reader's zone; an all-day end is the exclusive next midnight. */
export interface UnavailableSpan {
  allDay: boolean;
  start: string;
  end: string;
}

export interface UnavailableBlock {
  event: CalendarEvent;
  entry: Unavailability;
}

export function useUnavailability(
  orgSlug: string,
  userId: string,
  range: { start: string; end: string },
  timeZone: string,
  mine: boolean,
  enabled = true,
) {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["calendar", orgSlug, userId, "unavailability", range.start, range.end, timeZone],
    retry: false,
    enabled,
    queryFn: async () => {
      const at = (day: string) => new Date(wallInstant(`${day}T00:00`, timeZone)).toISOString();
      const search = new URLSearchParams({ from: at(range.start), to: at(range.end) });
      const result = await apiFetch(orgSlug, `${PATH}?${search}`, { background: true });
      return (result as { data: Unavailability[] }).data;
    },
  });
  const blocks: UnavailableBlock[] = useMemo(
    () =>
      (query.data ?? [])
        .filter((entry) => !mine || entry.userId === userId)
        .map((entry) => ({
          entry,
          event: {
            id: `unavailable:${entry.id}`,
            title:
              entry.userId === userId
                ? t("modules.calendar.unavailability.block")
                : t("modules.calendar.unavailability.blockOf", { name: entry.userName }),
            start: wallTime(Date.parse(entry.startsAt), timeZone),
            end: wallTime(Date.parse(entry.endsAt), timeZone),
            allDay: entry.allDay,
          },
        })),
    [query.data, mine, userId, timeZone, t],
  );
  return {
    blocks,
    refresh: () => queryClient.invalidateQueries({ queryKey: ["calendar", orgSlug, userId] }),
  };
}

export function UnavailableDialog({
  orgSlug,
  span,
  timeZone,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  span: UnavailableSpan;
  timeZone: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const fromId = useId();
  const toId = useId();
  const [allDay, setAllDay] = useState(span.allDay);
  // The date entries hold instants; an all-day one holds the day itself, the last day included.
  const instant = (wall: string) => new Date(wallInstant(wall, timeZone)).toISOString();
  const dayValue = (day: string) => `${day}T00:00:00.000Z`;
  const [from, setFrom] = useState<string | null>(() =>
    span.allDay ? dayValue(span.start.slice(0, 10)) : instant(span.start),
  );
  const [to, setTo] = useState<string | null>(() =>
    span.allDay ? dayValue(addDays(span.end.slice(0, 10), -1)) : instant(span.end),
  );
  const [comments, setComments] = useState("");
  const [problem, setProblem] = useState<"invalidRange" | "saveFailed" | null>(null);
  const [busy, setBusy] = useState(false);

  const changeAllDay = (next: boolean) => {
    setAllDay(next);
    const convert = (value: string | null, time: string) => {
      if (!value) return value;
      return next
        ? dayValue(wallTime(Date.parse(value), timeZone).slice(0, 10))
        : instant(`${value.slice(0, 10)}T${time}`);
    };
    setFrom(convert(from, "09:00"));
    setTo(convert(to, "17:00"));
  };

  async function save() {
    const startsAt = from && (allDay ? instant(`${from.slice(0, 10)}T00:00`) : from);
    const endsAt = to && (allDay ? instant(`${addDays(to.slice(0, 10), 1)}T00:00`) : to);
    if (!startsAt || !endsAt || Date.parse(endsAt) <= Date.parse(startsAt)) {
      setProblem("invalidRange");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await apiFetch(orgSlug, PATH, {
        method: "POST",
        body: { startsAt, endsAt, allDay, comments },
      });
      onSaved();
      onClose();
    } catch {
      setProblem("saveFailed");
      setBusy(false);
    }
  }

  return (
    <TopAlignedModal
      isOpen
      isDismissable={false}
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <form
        noValidate
        className="flex flex-col gap-4 px-8 py-6"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <h2 id={titleId} className="text-xl font-bold text-text-strong">
          {t("modules.calendar.unavailability.title")}
        </h2>
        <Checkbox
          label={t("modules.calendar.unavailability.allDay")}
          isSelected={allDay}
          onChange={changeAllDay}
        />
        <DateTimeInput
          id={fromId}
          label={t("modules.calendar.unavailability.from")}
          value={from}
          dateOnly={allDay}
          onChange={setFrom}
        />
        <DateTimeInput
          id={toId}
          label={t("modules.calendar.unavailability.to")}
          value={to}
          dateOnly={allDay}
          onChange={setTo}
        />
        <TextArea
          label={t("modules.calendar.unavailability.comments")}
          value={comments}
          maxLength={2000}
          onChange={setComments}
        />
        {problem ? (
          <p role="alert" className="text-md text-danger">
            {t(`modules.calendar.unavailability.${problem}`)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isPending={busy}>
            {t("modules.calendar.unavailability.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

export function UnavailabilityDetails({
  orgSlug,
  block,
  own,
  onClose,
  onRemoved,
}: {
  orgSlug: string;
  block: UnavailableBlock;
  own: boolean;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const titleId = useId();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const { entry, event } = block;

  const day = (wall: string) => formatDate(wall.slice(0, 10), format);
  const lastDay = addDays(event.end.slice(0, 10), -1);
  const period = event.allDay
    ? lastDay === event.start.slice(0, 10)
      ? day(event.start)
      : `${day(event.start)} – ${day(lastDay)}`
    : `${formatDateTime(entry.startsAt, format)} – ${formatDateTime(entry.endsAt, format)}`;

  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      await apiFetch(orgSlug, `${PATH}/${entry.id}`, { method: "DELETE" });
      onRemoved();
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="flex flex-col gap-3 px-8 py-6">
        <h2 id={titleId} className="text-xl font-bold text-text-strong">
          {event.title}
        </h2>
        <p>{period}</p>
        {entry.comments ? <p className="whitespace-pre-line">{entry.comments}</p> : null}
        {failed ? (
          <p role="alert" className="text-md text-danger">
            {t("modules.calendar.unavailability.removeFailed")}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
          {own ? (
            <Button isPending={busy} onPress={() => void remove()}>
              {t("modules.calendar.unavailability.remove")}
            </Button>
          ) : null}
        </div>
      </div>
    </TopAlignedModal>
  );
}
