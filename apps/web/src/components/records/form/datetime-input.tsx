"use client";

import { useState } from "react";
import { TextCalendarField } from "@/components/ui/text-calendar-field";
import { TextField } from "@/components/ui/text-field";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { dateTimePartsToIso, isoToDateTimeParts } from "@/lib/records/datetime-parts";
import { useDateMask } from "@/lib/records/use-date-mask";

export interface DateTimeInputProps {
  id: string;
  label: string;
  /** UTC ISO text, or null while empty. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** All day: the time entry is hidden and only the day is stored. */
  dateOnly?: boolean;
  /** A time-only draft until the user supplies a date. */
  initialTime?: string;
  required?: boolean;
  disabled?: boolean;
  errorMessage?: string;
}

/**
 * Date followed by a time, as in the Meeting Information dialog (MF-05 – MF-08). An incomplete
 * entry stays visible and reports an empty value, so validation can ask for it.
 */
export function DateTimeInput({
  id,
  label,
  value,
  onChange,
  dateOnly = false,
  initialTime,
  required,
  disabled,
  errorMessage,
}: DateTimeInputProps) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const { timeZone, clock = 12 } = useFormat();
  const mask = useDateMask();
  // The browser's own time entry follows the computer's clock, so it only serves the 12-hour one.
  const typed = language === "tr" || clock === 24;
  const [timeDraft, setTimeDraft] = useState<string | null>(null);
  const [written, setWritten] = useState(value);
  const [parts, setParts] = useState(() =>
    !value && !dateOnly && initialTime
      ? { date: "", time: initialTime }
      : isoToDateTimeParts(value, timeZone, dateOnly),
  );
  const reading = `${timeZone}|${dateOnly}`;
  const [writtenReading, setWrittenReading] = useState(reading);
  if (written !== value || writtenReading !== reading) {
    setTimeDraft(null);
    setWritten(value);
    setWrittenReading(reading);
    setParts(isoToDateTimeParts(value, timeZone, dateOnly));
  }
  function update(next: { date: string; time: string }) {
    setParts(next);
    const iso = dateTimePartsToIso(next, timeZone, dateOnly);
    setWritten(iso);
    onChange(iso);
  }
  return (
    <div className="record-form-datetime" data-record-form-datetime>
      <TextCalendarField
        id={id}
        label={t("recordUi.form.dateOf", { label })}
        hideLabel
        type="text"
        name={`${id}-date`}
        placeholder={mask.placeholder}
        value={mask.toDisplay(parts.date)}
        isRequired={required}
        isDisabled={disabled}
        isInvalid={Boolean(errorMessage)}
        errorMessage={errorMessage}
        validationBehavior="aria"
        onChange={(date) => update({ ...parts, date: mask.toModel(date) ?? "" })}
      />
      {dateOnly ? null : (
        <TextField
          id={`${id}-time`}
          label={t("recordUi.form.timeOf", { label })}
          hideLabel
          type={typed ? "text" : "time"}
          placeholder={typed && clock === 24 ? "HH:MM" : undefined}
          name={`${id}-time`}
          value={
            typed
              ? (timeDraft ?? (clock === 24 ? parts.time : turkishTime(parts.time)))
              : parts.time
          }
          isRequired={required}
          isDisabled={disabled}
          isInvalid={Boolean(errorMessage)}
          validationBehavior="aria"
          onChange={(time) => {
            if (!typed) {
              update({ ...parts, time });
              return;
            }
            setTimeDraft(time);
            update({ ...parts, time: parseTurkishTime(time) });
          }}
          onBlur={() => {
            if (parts.time) setTimeDraft(null);
          }}
        />
      )}
    </div>
  );
}

function turkishTime(time: string): string {
  if (!time) return "";
  const [hour, minute] = time.split(":");
  return `${String(Number(hour) % 12 || 12).padStart(2, "0")}:${minute} ${Number(hour) < 12 ? "ÖÖ" : "ÖS"}`;
}
function parseTurkishTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})\s*(ÖÖ|ÖS)?$/i.exec(value.trim());
  if (!match) return "";
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || hour > (match[3] ? 12 : 23) || (match[3] && hour < 1)) return "";
  if (match[3]) hour = (hour % 12) + (match[3].toLocaleUpperCase("tr") === "ÖS" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}
