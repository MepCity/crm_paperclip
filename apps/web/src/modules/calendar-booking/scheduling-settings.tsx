"use client";

import type { BookingConfig } from "@crm/core/calendar-booking/model";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { fieldClass, panelClass } from "./booking-ui";

type Unit = "minutes" | "hours" | "days";
const units = { minutes: 1, hours: 60, days: 1440 } as const;

export function MinuteInput({
  value,
  onChange,
  name,
  available = ["minutes", "hours", "days"],
}: {
  value: number;
  onChange: (value: number) => void;
  name: string;
  available?: Unit[];
}) {
  const t = useUiTranslations();
  const [unit, setUnit] = useState<Unit>(
    () =>
      [...available].reverse().find((unit) => value && value % units[unit] === 0) ??
      available[0] ??
      "minutes",
  );
  return (
    <div className="flex gap-2">
      <input
        aria-label={name}
        className={fieldClass}
        type="number"
        min={0}
        max={Math.floor(525600 / units[unit])}
        required
        value={value / units[unit]}
        onChange={(event) => onChange(Number(event.target.value) * units[unit])}
      />
      {available.length > 1 && (
        <select
          aria-label={`${name} ${t("settings.calendarBooking.minutes")}`}
          className={fieldClass}
          value={unit}
          onChange={(event) => {
            const next = event.target.value as Unit;
            onChange(Math.floor(value / units[unit]) * units[next]);
            setUnit(next);
          }}
        >
          {available.map((choice) => (
            <option key={choice} value={choice}>
              {t(`settings.calendarBooking.${choice}`)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export function PresetNumber({
  label,
  value,
  choices,
  onChange,
  min = 1,
  max,
  customDefault,
}: {
  label: string;
  value: number | null;
  choices: { value: number | null; label: string }[];
  onChange: (value: number | null) => void;
  min?: number;
  max: number;
  customDefault: number;
}) {
  const t = useUiTranslations();
  const [custom, setCustom] = useState(!choices.some((choice) => choice.value === value));
  return (
    <div className="space-y-1">
      <label className="block">
        {label}
        <select
          className={fieldClass}
          value={custom ? "custom" : String(value)}
          onChange={(event) => {
            const selected = event.target.value;
            setCustom(selected === "custom");
            onChange(
              selected === "custom" ? customDefault : selected === "null" ? null : Number(selected),
            );
          }}
        >
          {choices.map((choice) => (
            <option value={String(choice.value)} key={String(choice.value)}>
              {choice.label}
            </option>
          ))}
          <option value="custom">{t("settings.calendarBooking.custom")}</option>
        </select>
      </label>
      {custom && (
        <input
          aria-label={`${label} ${t("settings.calendarBooking.custom")}`}
          className={fieldClass}
          type="number"
          min={min}
          max={max}
          required
          value={value ?? customDefault}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      )}
    </div>
  );
}

export function SchedulingSettings({
  config,
  set,
}: {
  config: BookingConfig;
  set: <K extends keyof BookingConfig>(key: K, value: BookingConfig[K]) => void;
}) {
  const t = useUiTranslations();
  const minuteChoices = (choices: number[]) =>
    choices.map((value) => ({
      value,
      label:
        value === 0
          ? t("settings.calendarBooking.none")
          : value >= 60
            ? t("settings.calendarBooking.countHours", { count: value / 60 })
            : t("settings.calendarBooking.countMinutes", { count: value }),
    }));
  return (
    <section className={`${panelClass} space-y-4`}>
      <h2 className="text-lg font-semibold">{t("settings.calendarBooking.schedule")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>
          {t("settings.calendarBooking.step")}
          <input
            className={fieldClass}
            type="number"
            required
            min={1}
            max={1440}
            value={config.step}
            onChange={(event) => set("step", Number(event.target.value))}
          />
        </label>
        <div>
          {t("settings.calendarBooking.notice")}
          <MinuteInput
            name={t("settings.calendarBooking.notice")}
            value={config.notice}
            onChange={(value) => set("notice", value)}
          />
        </div>
        <label>
          {t("settings.calendarBooking.horizon")} ({t("settings.calendarBooking.days")})
          <input
            className={fieldClass}
            type="number"
            required
            min={1}
            max={365}
            value={config.horizon}
            onChange={(event) => set("horizon", Number(event.target.value))}
          />
        </label>
        {(["perSlot", "perDay", "perWeek"] as const).map((key) => (
          <PresetNumber
            key={key}
            label={t(`settings.calendarBooking.${key}`)}
            value={config[key]}
            max={10000}
            customDefault={key === "perSlot" ? 3 : 30}
            choices={[
              {
                value: null,
                label: t(
                  key === "perSlot"
                    ? "settings.calendarBooking.availability"
                    : "settings.calendarBooking.untilFull",
                ),
              },
              ...(key === "perSlot" ? [1, 2, 5] : [10, 20]).map((value) => ({
                value,
                label: String(value),
              })),
            ]}
            onChange={(value) => set(key, value)}
          />
        ))}
        {(["before", "after"] as const).map((key) => (
          <PresetNumber
            key={key}
            label={t(`settings.calendarBooking.${key}`)}
            value={config[key]}
            max={1440}
            customDefault={5}
            choices={minuteChoices([0, 10, 15, 30, 60, 120])}
            onChange={(value) => set(key, value ?? 0)}
          />
        ))}
      </div>
      {(["successUrl", "failureUrl"] as const).map((key) => (
        <div className="space-y-2" key={key}>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={config[key] !== null}
              onChange={(event) => set(key, event.target.checked ? "" : null)}
            />
            {t(`settings.calendarBooking.${key}`)}
          </label>
          {config[key] !== null && (
            <input
              className={fieldClass}
              type="url"
              required
              pattern="https?://.+"
              value={config[key]}
              aria-label={`${t(`settings.calendarBooking.${key}`)} ${t("settings.calendarBooking.url")}`}
              onChange={(event) => set(key, event.target.value)}
            />
          )}
        </div>
      ))}
      {(["reschedule", "cancel"] as const).map((key) => (
        <div className="space-y-2" key={key}>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={config[key] !== null}
              onChange={(event) => set(key, event.target.checked ? 5760 : null)}
            />
            {t(`settings.calendarBooking.${key}`)}
          </label>
          {config[key] !== null && (
            <div>
              {t("settings.calendarBooking.deadline")}
              <MinuteInput
                name={`${t(`settings.calendarBooking.${key}`)} ${t("settings.calendarBooking.deadline")}`}
                available={["hours", "days"]}
                value={config[key]}
                onChange={(value) => set(key, value)}
              />
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
