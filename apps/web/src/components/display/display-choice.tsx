"use client";

import { type ReactNode, useId } from "react";
import { Label, Radio, RadioGroup } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { choicesOf, type DisplaySettings, STANDARD } from "@/lib/display/model";
import { useDisplay } from "./display-provider";

/** Names of the values, under `display.page`; a value without an entry is its own name. */
const NAMES = {
  contrast: {},
  font: { figtree: "fontStandard", system: "fontSystem" },
  spacing: {},
  motion: {},
  mandatoryMark: { line: "lineStandard" },
  errorColor: {},
  focusSize: {},
} as const satisfies Partial<Record<keyof DisplaySettings, Record<string, string>>>;
export type ChoiceSetting = keyof typeof NAMES;

/** The order values are read in; the model lists the standard one first. */
const ORDER: Partial<Record<ChoiceSetting, readonly string[]>> = {
  spacing: ["normal", "condensed", "expanded", "widen"],
  motion: ["minimum", "default", "system"],
  mandatoryMark: ["asterisk", "line", "label"],
  focusSize: ["small", "medium", "large", "custom"],
};

function useChoice(setting: ChoiceSetting) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const names: Record<string, string> = NAMES[setting];
  return {
    value: settings[setting],
    choose: (value: string) => change({ [setting]: value }),
    options: (ORDER[setting] ?? (choicesOf(setting) as readonly string[])).map((id) => ({
      id,
      name: t(`display.page.${names[id] ?? id}` as MessageKey),
    })),
  };
}

/** One setting with a few values, as buttons side by side or as cards with a description. */
export function DisplayChoice({
  setting,
  describe,
}: {
  setting: ChoiceSetting;
  describe?: (value: string) => string;
}) {
  const t = useUiTranslations();
  const { value, choose, options } = useChoice(setting);
  return (
    <RadioGroup
      aria-label={t(`display.page.${setting}`)}
      orientation="horizontal"
      value={value}
      onChange={choose}
      className={describe ? "grid gap-3 sm:grid-cols-3" : "flex flex-wrap gap-2"}
    >
      {options.map(({ id, name }) => (
        <Radio
          key={id}
          value={id}
          className={
            "cursor-pointer rounded-md border border-control-border bg-surface px-4 py-2 text-sm text-text outline-none " +
            "data-hovered:bg-surface-hover data-selected:border-primary data-selected:text-primary " +
            "data-selected:font-semibold data-focus-visible:ring-2 data-focus-visible:ring-focus-ring"
          }
        >
          <span className="block">{name}</span>
          {describe ? (
            <span className="mt-1 block text-sm font-normal text-text-muted">{describe(id)}</span>
          ) : null}
        </Radio>
      ))}
    </RadioGroup>
  );
}

/** One setting with a few values, as a list that opens. */
export function DisplaySelect({
  setting,
  label,
  mark,
}: {
  setting: ChoiceSetting;
  label?: string;
  mark?: (value: string) => ReactNode;
}) {
  const t = useUiTranslations();
  const { value, choose, options } = useChoice(setting);
  return (
    <div className="w-72 max-w-full">
      <Select
        label={label ?? t(`display.page.${setting}`)}
        hideLabel={!label}
        items={options}
        value={value}
        onChange={(key) => key !== null && choose(String(key))}
      >
        {({ id, name }) => (
          <SelectItem id={id} textValue={name}>
            <span className="flex items-center gap-2">
              {mark?.(id)}
              {name}
            </span>
          </SelectItem>
        )}
      </Select>
    </div>
  );
}

const SIZES = ["small", "default", "large", "largest"] as const;

/** The size of the letters as a slider with four stops. */
export function TextSizeSlider() {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-sm text-text">
        {t("display.page.size")}
      </Label>
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="text-sm text-text-muted">
          {t("display.page.sample")}
        </span>
        <input
          id={id}
          type="range"
          min={0}
          max={SIZES.length - 1}
          step={1}
          value={SIZES.indexOf(settings.textSize)}
          aria-valuetext={t(`display.page.${settings.textSize}`)}
          className="w-56 accent-primary"
          onChange={(event) =>
            change({ textSize: SIZES[Number(event.target.value)] ?? STANDARD.textSize })
          }
        />
        <span aria-hidden className="text-xl text-text-muted">
          {t("display.page.sample")}
        </span>
        <ResetChoice setting="textSize" />
      </div>
    </div>
  );
}

/** Brings one setting back to its standard. */
export function ResetChoice({ setting }: { setting: "textSize" | "spacing" }) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  return (
    <Button
      variant="ghost"
      className="text-primary!"
      size="sm"
      isDisabled={settings[setting] === STANDARD[setting]}
      onPress={() => change({ [setting]: null })}
    >
      {t("display.page.resetOne")}
    </Button>
  );
}
