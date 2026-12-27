"use client";

import { foldCase } from "@crm/core/text";
import { Keyboard, MousePointerClick } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Dialog, Heading, Modal } from "react-aria-components";
import {
  DisplayChoice,
  DisplaySelect,
  ResetChoice,
  TextSizeSlider,
} from "@/components/display/display-choice";
import { DisplayTrial, useDisplay } from "@/components/display/display-provider";
import { STANDARD_LANDMARK_COLORS } from "@/components/display/landmarks";
import { FLASHES } from "@/components/display/screen-aids";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import { Icons } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { announceNotification } from "@/lib/display/events";
import {
  ACCESSIBILITY_KEYS,
  type DisplayPatch,
  type DisplaySettings,
  LANDMARK_COLORS,
  LANDMARKS,
  type LandmarkColor,
  type NumberKey,
  OFFERS_CONTRAST,
  rangeOf,
  STANDARD,
  type SwitchKey,
} from "@/lib/display/model";
import { PersonalTabs } from "@/modules/settings-personal/personal-tabs";
import { ShortcutsEditor } from "./shortcuts-editor";

const SECTIONS = {
  vision: [
    "reader",
    "zoom",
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
    "flash",
    "landmarks",
  ],
  keyboard: ["shortcuts", "voice"],
  interaction: ["readingFocus", "underlineLinks", "standardOrder"],
} as const satisfies Record<
  string,
  readonly (keyof DisplaySettings | "reader" | "zoom" | "voice")[]
>;
type SectionId = keyof typeof SECTIONS;
type PageSetting = (typeof SECTIONS)[SectionId][number];
const IDS = Object.keys(SECTIONS) as SectionId[];
const ICONS = { vision: Icons.eye, keyboard: Keyboard, interaction: MousePointerClick };

const isSwitch = (setting: PageSetting): setting is SwitchKey & PageSetting =>
  typeof (STANDARD as Record<string, unknown>)[setting] === "boolean";

/** Settings a person can look at before they keep them, with what the trial begins with. */
const TRIALS: Partial<Record<PageSetting, DisplayPatch>> = {
  font: {},
  textSize: {},
  spacing: {},
  readingFocus: { readingFocus: true },
};

/** Everything a person can change about how the pages read, move and answer to the keyboard. */
export function AccessibilityScreen() {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  // Who chose it while it was offered can leave it, and the card stays until the page is left.
  const [hasContrast, setHasContrast] = useState(OFFERS_CONTRAST);
  if (!hasContrast && settings.contrast !== STANDARD.contrast) setHasContrast(true);
  const settingsOf = (id: SectionId) =>
    (SECTIONS[id] as readonly PageSetting[]).filter(
      (setting) => setting !== "contrast" || hasContrast,
    );
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState(false);
  const needle = foldCase(query.trim());
  const matches = (setting: PageSetting) =>
    [t(`display.page.${setting}`), t(`display.page.${setting}Text`)].some((text) =>
      foldCase(text).includes(needle),
    );
  const found = IDS.map((id) => ({
    id,
    settings: settingsOf(id).filter(matches),
  })).filter(({ settings }) => settings.length);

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
        <div className="flex items-center gap-3">
          <Button variant="ghost" className="text-primary!" onPress={() => setAsking(true)}>
            {t("display.page.reset")}
          </Button>
          <div className="w-64">
            <TextField
              label={t("display.page.search")}
              hideLabel
              placeholder={t("display.page.search")}
              value={query}
              onChange={setQuery}
            />
          </div>
        </div>
      </div>
      {needle ? (
        found.map(({ id, settings }) => (
          <section key={id} aria-labelledby={`accessibility-${id}`} className="px-6 pb-6">
            <h2 id={`accessibility-${id}`} className="pb-3 text-md font-semibold text-text">
              {t(`display.page.${id}`)}
            </h2>
            <Cards settings={settings} />
          </section>
        ))
      ) : (
        <Tabs className="px-6 pb-6">
          <TabList aria-label={t("display.page.title")}>
            {IDS.map((id) => {
              const TabIcon = ICONS[id];
              return (
                <Tab key={id} id={id}>
                  <span className="flex items-center gap-2">
                    <TabIcon aria-hidden className="size-4" />
                    {t(`display.page.${id}`)}
                  </span>
                </Tab>
              );
            })}
          </TabList>
          {IDS.map((id) => (
            <TabPanel key={id} id={id}>
              <Cards settings={settingsOf(id)} />
            </TabPanel>
          ))}
        </Tabs>
      )}
      {found.length ? null : (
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

const Cards = ({ settings }: { settings: readonly PageSetting[] }) => (
  <div className="flex flex-col gap-4">
    {settings.map((setting) => (
      <Card key={setting} setting={setting} />
    ))}
  </div>
);

function Card({ setting }: { setting: PageSetting }) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const name = t(`display.page.${setting}`);
  const trial = TRIALS[setting];
  return (
    <div
      className="rounded-lg border border-border bg-surface p-4"
      data-accessibility-setting={setting}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="max-w-3xl min-w-64 flex-1">
          <h3 className="text-sm font-semibold text-text">{name}</h3>
          <p className="text-sm text-text-muted">{t(`display.page.${setting}Text`)}</p>
        </div>
        <div className="flex items-center gap-4">
          {trial ? <LivePreview setting={setting} name={name} start={trial} /> : null}
          {setting === "flash" ? <FlashPreview /> : null}
          {setting === "landmarks" ? (
            <LivePreview
              setting={setting}
              name={name}
              start={{ landmarks: true }}
              label={t("display.page.preview")}
            />
          ) : null}
          {isSwitch(setting) ? (
            <Switch
              label={name}
              hideLabel
              isSelected={settings[setting]}
              onChange={(on) => change({ [setting]: on })}
            />
          ) : null}
          {setting === "voice" ? (
            <>
              <span className="text-sm text-text-muted">{t("display.page.notYet")}</span>
              <Switch label={name} hideLabel isDisabled isSelected={false} />
            </>
          ) : null}
        </div>
      </div>
      <Details setting={setting} />
    </div>
  );
}

/** What a setting offers below its description. */
function Details({ setting }: { setting: PageSetting }) {
  const t = useUiTranslations();
  const { settings } = useDisplay();
  let content: ReactNode = null;
  if (setting === "font") content = <DisplayChoice setting={setting} />;
  else if (setting === "contrast") content = <DisplayChoice setting="contrast" />;
  else if (setting === "textSize") content = <TextSizeSlider />;
  else if (setting === "spacing") content = <Spacing />;
  else if (setting === "motion")
    content = (
      <DisplayChoice
        setting="motion"
        describe={(value) =>
          t(
            value === "minimum"
              ? "display.page.minimumText"
              : value === "system"
                ? "display.page.systemText"
                : "display.page.defaultText",
          )
        }
      />
    );
  else if (setting === "mandatoryMark") content = <MandatoryMark />;
  else if (setting === "errorColor") content = <ErrorMessage />;
  else if (setting === "landmarks" && settings.landmarks) content = <LandmarkColors />;
  else if (setting === "shortcuts") content = <Shortcuts />;
  else if (setting === "readingFocus" && settings.readingFocus) content = <FocusSize />;
  return content ? <div className="mt-3">{content}</div> : null;
}

const Spacing = () => {
  const t = useUiTranslations();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <DisplaySelect setting="spacing" label={t("display.page.characterSpacing")} />
      <ResetChoice setting="spacing" />
    </div>
  );
};

/** A window to try a setting in; the page behind it follows, and only "Apply" keeps the choice. */
function LivePreview({
  setting,
  name,
  start,
  label,
}: {
  setting: PageSetting;
  name: string;
  start: DisplayPatch;
  label?: string;
}) {
  const t = useUiTranslations();
  const [isOpen, setOpen] = useState(false);
  const title = label ?? t("display.page.livePreview");
  return (
    <>
      <Button
        variant="ghost"
        className="text-primary!"
        size="sm"
        aria-label={`${title}: ${name}`}
        onPress={() => setOpen(true)}
      >
        {title}
      </Button>
      <DialogOverlay
        isDismissable
        isOpen={isOpen}
        onOpenChange={setOpen}
        backdropClassName="bg-overlay/10"
      >
        <Modal className="max-h-full w-full max-w-2xl overflow-auto rounded-lg border border-border bg-surface p-6 shadow-lg">
          <Dialog className="outline-none" data-testid="display-trial">
            <Heading slot="title" className="text-lg font-semibold text-text">
              {name}
            </Heading>
            <p className="mb-4 text-sm text-text-muted">{t("display.page.trialText")}</p>
            <DisplayTrial start={start}>
              {(keep) => (
                <>
                  <TrialControls setting={setting} />
                  <div className="mt-6 flex justify-end gap-2">
                    <Button variant="secondary" onPress={() => setOpen(false)}>
                      {t("common.actions.cancel")}
                    </Button>
                    <Button
                      variant="primary"
                      onPress={() => {
                        keep();
                        setOpen(false);
                      }}
                    >
                      {t("display.page.apply")}
                    </Button>
                  </div>
                </>
              )}
            </DisplayTrial>
          </Dialog>
        </Modal>
      </DialogOverlay>
    </>
  );
}

function TrialControls({ setting }: { setting: PageSetting }) {
  if (setting === "font") return <DisplayChoice setting="font" />;
  if (setting === "textSize") return <TextSizeSlider />;
  if (setting === "spacing") return <Spacing />;
  if (setting === "readingFocus") return <FocusSize />;
  return <LandmarkColors />;
}

/** Shows once what a notification will look like, also while the setting is off. */
function FlashPreview() {
  const t = useUiTranslations();
  const { tryOut } = useDisplay();
  const [round, setRound] = useState(0);
  const name = t("display.page.preview");
  const end = useRef(tryOut);
  end.current = tryOut;
  useEffect(() => {
    if (!round) return;
    end.current({ flash: true });
    // The page starts to listen with the next frame.
    const begin = setTimeout(announceNotification, 50);
    const stop = setTimeout(
      () => end.current(null),
      100 + FLASHES.count * (FLASHES.lit + FLASHES.dark),
    );
    return () => {
      clearTimeout(begin);
      clearTimeout(stop);
      end.current(null);
    };
  }, [round]);
  return (
    <Button
      variant="ghost"
      className="text-primary!"
      size="sm"
      aria-label={`${name}: ${t("display.page.flash")}`}
      onPress={() => setRound((now) => now + 1)}
    >
      {name}
    </Button>
  );
}

function Sample({ children }: { children: ReactNode }) {
  const t = useUiTranslations();
  return (
    <div className="mt-3 max-w-md rounded-md border border-border p-4">
      <p className="mb-2 text-sm font-semibold text-text">{t("display.page.preview")}</p>
      {children}
    </div>
  );
}

function MandatoryMark() {
  const t = useUiTranslations();
  const { mandatoryMark } = useDisplay().settings;
  const id = useId();
  return (
    <>
      <DisplaySelect setting="mandatoryMark" />
      <Sample>
        <label htmlFor={id} className="mb-1 block text-sm text-text">
          {t("display.page.sampleName")}
          {mandatoryMark === "line" ? null : (
            <span className="text-danger">
              {mandatoryMark === "asterisk" ? " *" : ` (${t("display.requiredWord")})`}
            </span>
          )}
        </label>
        <input
          id={id}
          aria-required
          placeholder={t("display.page.sampleEntry")}
          className={`h-8 w-full rounded-md border border-control-border bg-surface px-2 text-sm text-text ${
            mandatoryMark === "line" ? "border-l-2 border-l-(--color-form-required)" : ""
          }`}
        />
      </Sample>
    </>
  );
}

function ErrorMessage() {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  return (
    <>
      <div className="flex flex-wrap items-end gap-6">
        <DisplaySelect
          setting="errorColor"
          label={t("display.page.errorMessageColor")}
          mark={(color) => (
            <span
              aria-hidden
              data-error-color-swatch={color}
              className="size-4 shrink-0 rounded-sm"
              style={{ background: "var(--color-form-error)" }}
            />
          )}
        />
        <Checkbox
          label={t("display.page.errorIcon")}
          isSelected={settings.errorIcon}
          onChange={(on) => change({ errorIcon: on })}
        />
      </div>
      <Sample>
        <p className="record-form-validation-error text-sm text-form-error">
          {t("display.page.errorSample")}
        </p>
      </Sample>
    </>
  );
}

function Shortcuts() {
  const t = useUiTranslations();
  const [shown, setShown] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        className="text-primary!"
        size="sm"
        aria-expanded={shown}
        onPress={() => setShown((now) => !now)}
      >
        {t("display.page.viewShortcuts")}
      </Button>
      {shown ? <ShortcutsEditor /> : null}
    </>
  );
}

function FocusSize() {
  const { settings } = useDisplay();
  return (
    <div className="flex flex-col gap-3">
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
