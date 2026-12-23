"use client";

import {
  formatDate,
  formatDateTime,
  formatNumberInput,
  zonedDateTime,
  zonedDateTimeToInstant,
} from "@crm/core/format";
import { isNumberType, VARIABLE_LIMITS, type VariableType } from "@crm/core/variables/model";
import { useState } from "react";
import { DecimalField } from "@/components/ui/decimal-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";

/** A stored value as people read it. */
export function useVariableText() {
  const t = useUiTranslations();
  const format = useFormat();
  return (type: VariableType, value: string | null): string => {
    if (type === "checkbox") return t(`developer.variables.${value === "true" ? "yes" : "no"}`);
    if (value === null) return "";
    if (type === "datetime") return formatDateTime(value, format);
    if (type === "date") return formatDate(value, format);
    if (!isNumberType(type)) return value;
    const number = formatNumberInput(Number(value), format);
    if (type !== "percent") return number;
    return format.language === "tr" ? `%${number}` : `${number}%`;
  };
}

/** The entry of a value; it hands over the text that is stored. */
export function VariableValue({
  label,
  type,
  value,
  onChange,
}: {
  label: string;
  type: VariableType;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const zone = format.timeZone ?? "UTC";
  const [clock, setClock] = useState(() =>
    type === "datetime" && value && Number.isFinite(Date.parse(value))
      ? zonedDateTime(Date.parse(value), zone)
      : { date: "", time: "" },
  );
  if (type === "checkbox")
    return (
      <label className="flex items-center gap-2 text-sm text-text">
        <input
          type="checkbox"
          checked={value === "true"}
          onChange={(event) => onChange(String(event.target.checked))}
        />
        {label}
      </label>
    );
  if (isNumberType(type)) {
    const number = value === null ? null : Number(value);
    return (
      <DecimalField
        label={label}
        value={number === null || Number.isNaN(number) ? value : number}
        maximumFractionDigits={type === "integer" ? 0 : 9}
        // A text that is no number goes on as it is; the server refuses it by name.
        onChange={(next) => onChange(next === null ? null : String(next))}
      />
    );
  }
  if (type === "datetime") {
    const set = (next: { date: string; time: string }) => {
      setClock(next);
      if (!next.date) return onChange(null);
      onChange(
        zonedDateTimeToInstant(next.date, next.time || "00:00", zone)?.toISOString() ?? next.date,
      );
    };
    return (
      <div>
        <div className="flex flex-wrap items-end gap-2">
          <Labeled label={label}>
            <input
              type="date"
              className={controlClass}
              value={clock.date}
              onChange={(event) => set({ ...clock, date: event.target.value })}
            />
          </Labeled>
          <input
            type="time"
            aria-label={t("developer.variables.time", { label })}
            className={controlClass}
            value={clock.time}
            onChange={(event) => set({ ...clock, time: event.target.value })}
          />
        </div>
        <p className="mt-1 text-sm text-text-muted">
          {t("developer.variables.dateHint", { zone })}
        </p>
      </div>
    );
  }
  if (type === "textarea")
    return (
      <Labeled label={label}>
        <textarea
          rows={4}
          className={controlClass}
          maxLength={VARIABLE_LIMITS.textarea}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value || null)}
        />
      </Labeled>
    );
  const kind = { date: "date", email: "email", phone: "tel", url: "url" } as const;
  return (
    <Labeled label={label}>
      <input
        type={kind[type as keyof typeof kind] ?? "text"}
        inputMode={type === "long" ? "numeric" : undefined}
        className={controlClass}
        maxLength={VARIABLE_LIMITS.text}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
      />
    </Labeled>
  );
}
