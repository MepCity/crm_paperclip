"use client";

import type { BookingFieldOption } from "@crm/core/calendar-booking/model";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { fieldClass } from "./booking-ui";

export function BookingFieldInput({
  field,
  id,
  module,
  value,
  onChange,
  required,
}: {
  field: BookingFieldOption;
  id?: string;
  module: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  if (field.choices.length) {
    const multiple = ["multiselectpicklist", "multi-picklist"].includes(field.dataType);
    return (
      <select
        id={id}
        aria-label={field.label}
        className={fieldClass}
        multiple={multiple}
        value={multiple ? value.split("\n").filter(Boolean) : value}
        onChange={(event) =>
          onChange(
            multiple
              ? Array.from(event.target.selectedOptions, ({ value }) => value).join("\n")
              : event.target.value,
          )
        }
        required={required}
      >
        {!multiple && <option value="">{t("settings.calendarBooking.choose")}</option>}
        {field.choices.map((choice) => (
          <option key={choice.storedValue} value={choice.storedValue}>
            {display.getPicklistOptionLabel(module, field.apiName, choice)}
          </option>
        ))}
      </select>
    );
  }
  if (field.dataType === "boolean" || field.dataType === "checkbox")
    return (
      <select
        id={id}
        aria-label={field.label}
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
      >
        <option value="">{t("settings.calendarBooking.choose")}</option>
        <option value="true">{t("display.switchOn")}</option>
        <option value="false">{t("display.switchOff")}</option>
      </select>
    );
  if (field.dataType === "textarea")
    return (
      <textarea
        id={id}
        aria-label={field.label}
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={4000}
        required={required}
      />
    );
  const type =
    {
      date: "date",
      datetime: "datetime-local",
      email: "email",
      phone: "tel",
      url: "url",
      website: "url",
      integer: "number",
      double: "number",
      currency: "number",
      number: "number",
    }[field.dataType] ?? "text";
  return (
    <input
      id={id}
      aria-label={field.label}
      className={fieldClass}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={4000}
      required={required}
      type={type}
      step={type === "number" && field.dataType !== "integer" ? "any" : undefined}
    />
  );
}
