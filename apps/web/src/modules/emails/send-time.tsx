"use client";

import { instantOfWallTime, wallTimeOf } from "@crm/core/time-zone";
import { useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";

const HOUR = 3_600_000;

/** The day and time something is to be sent, in the reader's zone; the next full hour at first. */
export function useSendTime(at?: string) {
  const { timeZone } = useFormat();
  const [now] = useState(() => new Date());
  const [start] = useState(() => {
    const given = at ? new Date(at) : null;
    const next = new Date((Math.floor(now.getTime() / HOUR) + 1) * HOUR);
    return wallTimeOf(given && given > now ? given : next, timeZone);
  });
  const [date, setDate] = useState<string | null>(start.slice(0, 10));
  const [time, setTime] = useState(start.slice(11, 16));
  return {
    date,
    setDate,
    time,
    setTime,
    today: wallTimeOf(now, timeZone).slice(0, 10),
    timeZone,
    /** Null: no time, or one that has passed. */
    chosen(): string | null {
      const instant = date && time ? instantOfWallTime(`${date}T${time}`, timeZone) : null;
      return instant && instant.getTime() > Date.now() ? instant.toISOString() : null;
    },
  };
}

export function SendTimeFields({ value }: { value: ReturnType<typeof useSendTime> }) {
  const t = useUiTranslations();
  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <DatePicker
          label={t("modules.emails.scheduleDate")}
          value={value.date}
          minValue={value.today}
          onChange={value.setDate}
        />
        <Labeled label={t("modules.emails.scheduleTime")}>
          <input
            type="time"
            className={controlClass}
            value={value.time}
            onChange={(event) => value.setTime(event.target.value)}
          />
        </Labeled>
      </div>
      <p className="text-sm text-text-muted">
        {t("modules.emails.scheduleZone", { zone: value.timeZone })}
      </p>
    </>
  );
}
