"use client";

import { foldCase } from "@crm/core/text";
import { type ReactNode, useState } from "react";
import { type ChoiceSetting, DisplayChoice } from "@/components/display/display-choice";
import { useDisplay } from "@/components/display/display-provider";
import { STANDARD_LANDMARK_COLORS } from "@/components/display/landmarks";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { announceNotification } from "@/lib/display/events";
import {
  ACCESSIBILITY_KEYS,
  LANDMARK_COLORS,
  LANDMARKS,
  type LandmarkColor,
  type NumberKey,
  rangeOf,
  STANDARD,
  type SwitchKey,
} from "@/lib/display/model";
import { PersonalTabs } from "@/modules/settings-personal/personal-tabs";
import { ShortcutsEditor } from "./shortcuts-editor";

type Setting = ChoiceSetting | SwitchKey | "reader";
const SECTIONS = {
  vision: [
    "reader",
    "font",
    "textSize",
    "contrast",
    "spacing",
    "magnify",
    "motion",
    "switchLabels",
    "strikeDisabled",
    "formModes",
    "mandatoryMark",
    "errorColor",
    "errorIcon",
    "flash",
    "landmarks",
  ],
  keyboard: ["shortcuts", "standardOrder"],
  interaction: ["readingFocus", "underlineLinks"],
} as const satisfies Record<string, readonly Setting[]>;
type PageSetting = (typeof SECTIONS)[keyof typeof SECTIONS][number];

const isSwitch = (setting: Setting): setting is SwitchKey =>
  setting !== "reader" && typeof STANDARD[setting] === "boolean";

/** Everything a person can change about how the pages read, move and answer to the keyboard. */
export function AccessibilityScreen() {
  const t = useUiTranslations();
  const { change } = useDisplay();
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState(false);
  const needle = foldCase(query.trim());
  const matches = (setting: PageSetting) =>
    [t(`display.page.${setting}`), t(`display.page.${setting}Text`)].some((text) =>
      foldCase(text).includes(needle),
    );
  const sections = (Object.keys(SECTIONS) as (keyof typeof SECTIONS)[])
    .map((id) => ({ id, settings: (SECTIONS[id] as readonly PageSetting[]).filter(matches) }))
    .filter(({ settings }) => settings.length);

  return (
    <div
      className="rounded-lg border border-border bg-surface shadow-xs"
      data-settings-accessibility
    >
      <PersonalTabs current="accessibility" />
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 py-5">
        <div>
          <h1 className="text-lg font-semibold text-text">{t("display.page.title")}</h1>
          <p className="text-sm text-text-muted">{t("display.page.intro")}</p>
        </div>
        <div className="flex items-end gap-3">
          <div className="w-64">
            <TextField
              label={t("display.page.search")}
              hideLabel
              placeholder={t("display.page.search")}
              value={query}
              onChange={setQuery}
            />
          </div>
          <Button variant="secondary" onPress={() => setAsking(true)}>
            {t("display.page.reset")}
          </Button>
        </div>
      </div>
      {sections.map(({ id, settings }) => (
        <section key={id} aria-labelledby={`accessibility-${id}`} className="px-6 pb-6">
          <h2
            id={`accessibility-${id}`}
            className="border-b border-border pb-2 text-md font-semibold text-text"
          >
            {t(`display.page.${id}`)}
          </h2>
          <div className="divide-y divide-border">
            {settings.map((setting) => (
              <Row key={setting} setting={setting} />
            ))}
          </div>
        </section>
      ))}
      {sections.length ? null : (
        <p role="status" className="px-6 pb-8 text-sm text-text-muted">
          {t("display.page.none")}
        </p>
      )}
      <ConfirmDialog
        isOpen={asking}
        onOpenChange={setAsking}
        title={t("display.page.resetQuestion")}
        message={t("display.page.resetText")}
        confirmLabel={t("display.page.reset")}
        cancelLabel={t("common.actions.cancel")}
        onConfirm={() => {
          change(Object.fromEntries(ACCESSIBILITY_KEYS.map((key) => [key, null])));
          setAsking(false);
        }}
      />
    </div>
  );
}

function Row({ setting }: { setting: PageSetting }) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const name = t(`display.page.${setting}`);
  let control: ReactNode = null;
  if (isSwitch(setting))
    control = (
      <Switch
        label={name}
        hideLabel
        isSelected={settings[setting]}
        onChange={(on) => change({ [setting]: on })}
      />
    );
  else if (setting !== "reader") control = <DisplayChoice setting={setting} hideLabel />;
  return (
    <div className="py-4" data-accessibility-setting={setting}>
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="max-w-xl min-w-64 flex-1">
          <h3 className="text-sm font-semibold text-text">{name}</h3>
          <p className="text-sm text-text-muted">{t(`display.page.${setting}Text`)}</p>
        </div>
        {control}
      </div>
      <Details setting={setting} />
    </div>
  );
}

/** What belongs to a setting once it is on. */
function Details({ setting }: { setting: PageSetting }) {
  const t = useUiTranslations();
  const { settings } = useDisplay();
  if (setting === "errorColor")
    return (
      <p className="record-form-validation-error mt-2 text-sm text-form-error">
        {t("display.page.errorSample")}
      </p>
    );
  if (setting === "flash" && settings.flash)
    return (
      <Button variant="secondary" size="compact" className="mt-3" onPress={announceNotification}>
        {t("display.page.tryFlash")}
      </Button>
    );
  if (setting === "landmarks" && settings.landmarks) return <LandmarkColors />;
  if (setting === "shortcuts" && settings.shortcuts) return <ShortcutsEditor />;
  if (setting === "readingFocus" && settings.readingFocus)
    return (
      <div className="mt-3 flex flex-col gap-3">
        <DisplayChoice setting="focusSize" />
        {settings.focusSize === "custom" ? (
          <div className="flex flex-wrap gap-6">
            <Range setting="focusHeight" unit="pixels" step={10} />
            <Range setting="focusWidth" unit="pixels" step={50} />
            <Range setting="focusMask" unit="percent" step={5} />
          </div>
        ) : null}
      </div>
    );
  return null;
}

function Range({
  setting,
  unit,
  step,
}: {
  setting: NumberKey;
  unit: "pixels" | "percent";
  step: number;
}) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const value = settings[setting];
  const shown = t(`display.page.${unit}`, { value: String(value) });
  return (
    <label className="flex flex-col gap-1 text-sm text-text">
      <span>
        {t(`display.page.${setting}`)}: <span className="text-text-muted">{shown}</span>
      </span>
      <input
        type="range"
        {...rangeOf(setting)}
        step={step}
        value={value}
        aria-valuetext={shown}
        className="w-56 accent-primary"
        onChange={(event) => change({ [setting]: Number(event.target.value) })}
      />
    </label>
  );
}

function LandmarkColors() {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {LANDMARKS.map((role) => {
        const name = t(`display.landmark.${role}`);
        return (
          <label key={role} className="flex flex-col gap-1 text-sm text-text">
            {name}
            <select
              aria-label={t("display.page.colorOf", { name })}
              value={settings.landmarkColors[role] ?? STANDARD_LANDMARK_COLORS[role]}
              className="h-8 rounded-md border border-control-border bg-surface px-2 text-sm text-text"
              onChange={(event) =>
                change({
                  landmarkColors: {
                    ...settings.landmarkColors,
                    [role]: event.target.value as LandmarkColor,
                  },
                })
              }
            >
              {LANDMARK_COLORS.map((color) => (
                <option key={color} value={color}>
                  {t(`display.page.${color}`)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}
