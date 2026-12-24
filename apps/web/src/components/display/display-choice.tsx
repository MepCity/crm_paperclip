"use client";

import { RadioGroup } from "@/components/ui/radio-group";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { choicesOf, type DisplaySettings } from "@/lib/display/model";
import { useDisplay } from "./display-provider";

/** Names of the values, under `display.page`; a value without an entry is its own name. */
const NAMES = {
  textSize: {},
  contrast: {},
  font: { figtree: "fontStandard", system: "fontSystem" },
  spacing: {},
  motion: {},
  mandatoryMark: {},
  errorColor: {},
  focusSize: {},
} as const satisfies Partial<Record<keyof DisplaySettings, Record<string, string>>>;
export type ChoiceSetting = keyof typeof NAMES;

/** The order values are read in; the model lists the standard one first. */
const ORDER: Partial<Record<ChoiceSetting, readonly string[]>> = {
  textSize: ["small", "default", "large", "largest"],
  spacing: ["condensed", "normal", "expanded", "widen"],
  motion: ["minimum", "default", "system"],
  focusSize: ["small", "medium", "large", "custom"],
};

/** One setting with a few values, as a row of radio buttons. */
export function DisplayChoice({
  setting,
  hideLabel,
}: {
  setting: ChoiceSetting;
  hideLabel?: boolean;
}) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const names: Record<string, string> = NAMES[setting];
  const values = ORDER[setting] ?? (choicesOf(setting) as readonly string[]);
  return (
    <RadioGroup
      label={t(`display.page.${setting}`)}
      hideLabel={hideLabel ?? false}
      orientation="horizontal"
      value={settings[setting]}
      onChange={(value) => change({ [setting]: value })}
      options={values.map((value) => ({
        value,
        label: t(`display.page.${names[value] ?? value}` as MessageKey),
      }))}
    />
  );
}
