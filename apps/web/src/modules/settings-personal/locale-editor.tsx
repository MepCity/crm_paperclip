"use client";

import {
  countryFormats,
  countryOptions,
  DATE_PATTERNS,
  DISTANCE_UNITS,
  type FormatOptions,
  formatNumber,
  NUMBER_FORMAT_IDS,
  NUMBER_FORMATS,
} from "@crm/core/format";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { TimeZoneSelect, timeZoneLabel } from "@/components/ui/time-zone-select";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { supportedLanguage, type UiLanguage } from "@/i18n/resolve-language";
import type { PersonalFormatInput, PersonalSettingsActions } from "./port";

const controlClass = "rounded border border-control-border bg-surface px-3 py-2 text-md";
const SAMPLE = 123456.789;
/** Each language by its own name, in every interface language. */
export const LANGUAGE_NAMES = { en: "English", tr: "Türkçe" } as const;
const uiLanguages = Object.keys(LANGUAGE_NAMES) as UiLanguage[];

/** Every format is the person's own; the first choice of each follows the organization. */
export function LocaleEditor({
  organization,
  personal,
  onSaveFormat,
  onClose,
}: {
  /** What applies while the person chooses nothing. */
  organization: FormatOptions;
  personal: PersonalFormatInput;
  onSaveFormat: PersonalSettingsActions["saveFormat"];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const current = useUiLanguage();
  const [language, setLanguage] = useState<UiLanguage>(current);
  const [draft, setDraft] = useState(personal);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const router = useRouter();
  const [changed] = useChanged({ language, draft });
  const unsaved = useUnsavedChanges(changed);
  const countries = useMemo(() => countryOptions(current), [current]);
  const inherited = (value: string) => t("settings.personal.organizationDefault", { value });
  const hours = (clock: number) =>
    t(clock === 24 ? "settings.labels.hours24" : "settings.labels.hours12");

  async function save() {
    setPending(true);
    setError(false);
    try {
      if (language !== current) {
        const response = await fetch("/api/personal-settings/language", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ language }),
        });
        if (!response.ok) throw new Error("SaveFailed");
      }
      const saved = await onSaveFormat(draft);
      if (saved.status !== "success") throw new Error("SaveFailed");
      await unsaved.settle();
      router.refresh();
      onClose();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  const row = (id: string, label: string, control: ReactNode) => (
    <div className="contents">
      <label htmlFor={id} className="self-center text-right text-muted-foreground">
        {label}
      </label>
      {control}
    </div>
  );
  return (
    <div className="flex flex-col gap-3 text-sm">
      {unsaved.dialog}
      <div className="grid grid-cols-[200px_minmax(0,28rem)] gap-x-6 gap-y-3">
        {row(
          "ui-language",
          t("settings.language"),
          <select
            id="ui-language"
            className={controlClass}
            value={language}
            disabled={pending}
            onChange={(event) => setLanguage(supportedLanguage(event.target.value) ?? current)}
          >
            {uiLanguages.map((code) => (
              <option key={code} value={code}>
                {LANGUAGE_NAMES[code]}
              </option>
            ))}
          </select>,
        )}
        {row(
          "personal-country",
          t("settings.countryLocale"),
          <select
            id="personal-country"
            className={controlClass}
            value={draft.countryLocale ?? ""}
            disabled={pending}
            onChange={(event) => {
              const countryLocale = event.target.value || null;
              const formats = countryLocale ? countryFormats(countryLocale) : null;
              setDraft({
                ...draft,
                countryLocale,
                dateFormat: formats?.datePattern ?? null,
                timeFormat: formats?.clock ?? null,
                numberFormat: formats?.numberFormat ?? null,
              });
            }}
          >
            <option value="">{t("settings.personal.noCountry")}</option>
            {countries.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </select>,
        )}
        {row(
          "personal-date-format",
          t("settings.dateFormat"),
          <select
            id="personal-date-format"
            className={controlClass}
            value={draft.dateFormat ?? ""}
            disabled={pending}
            onChange={(event) => setDraft({ ...draft, dateFormat: event.target.value || null })}
          >
            <option value="">
              {inherited((organization.datePattern ?? "MM/dd/yyyy").toUpperCase())}
            </option>
            {DATE_PATTERNS.map((pattern) => (
              <option key={pattern} value={pattern}>
                {pattern.toUpperCase()}
              </option>
            ))}
          </select>,
        )}
        {row(
          "personal-time-format",
          t("settings.timeFormat"),
          <select
            id="personal-time-format"
            className={controlClass}
            value={draft.timeFormat ?? ""}
            disabled={pending}
            onChange={(event) =>
              setDraft({ ...draft, timeFormat: Number(event.target.value) || null })
            }
          >
            <option value="">{inherited(hours(organization.clock ?? 12))}</option>
            <option value={12}>{hours(12)}</option>
            <option value={24}>{hours(24)}</option>
          </select>,
        )}
        {row(
          "personal-time-zone",
          t("settings.timeZone"),
          <TimeZoneSelect
            id="personal-time-zone"
            value={draft.timeZone ?? ""}
            onChange={(timeZone) => setDraft({ ...draft, timeZone: timeZone || null })}
            disabled={pending}
            emptyLabel={t("settings.organizationTimeZone", {
              zone: timeZoneLabel(organization.timeZone),
            })}
          />,
        )}
        {row(
          "personal-distance-unit",
          t("settings.distanceUnit"),
          <select
            id="personal-distance-unit"
            className={controlClass}
            value={draft.distanceUnit ?? DISTANCE_UNITS[0]}
            disabled={pending}
            onChange={(event) => setDraft({ ...draft, distanceUnit: event.target.value })}
          >
            {DISTANCE_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {t(`settings.personal.distance.${unit}`)}
              </option>
            ))}
          </select>,
        )}
        {row(
          "personal-number-format",
          t("settings.numberFormat"),
          <select
            id="personal-number-format"
            className={controlClass}
            value={draft.numberFormat ?? ""}
            disabled={pending}
            onChange={(event) => setDraft({ ...draft, numberFormat: event.target.value || null })}
          >
            <option value="">{inherited(formatNumber(SAMPLE, organization))}</option>
            {NUMBER_FORMAT_IDS.map((id) => (
              <option key={id} value={id}>
                {formatNumber(SAMPLE, { ...organization, ...NUMBER_FORMATS[id] })}
              </option>
            ))}
          </select>,
        )}
      </div>
      <p className="text-text-muted">{t("settings.personal.countryHelp")}</p>
      {error && <p role="alert">{t("settings.saveError")}</p>}
      <div className="flex gap-2">
        <Button onPress={() => void save()} isPending={pending}>
          {t("common.actions.save")}
        </Button>
        <Button variant="secondary" isDisabled={pending} onPress={() => leaveOpenForms(onClose)}>
          {t("common.actions.cancel")}
        </Button>
      </div>
    </div>
  );
}
