"use client";

import {
  anchoredFiscalYear,
  daysInMonth,
  type FiscalYearInput,
  type FiscalYearSettings,
  fiscalSpan,
  fiscalSpanOf,
  fiscalYear,
  formatDate,
  formatDateTime,
  formatNumber,
  namesYears,
  QUARTER_FORMATS,
  type SurplusWeek,
  YEAR_FORMATS,
  zonedDay,
} from "@crm/core/format";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { RadioGroup } from "@/components/ui/radio-group";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { fiscalSpanLabel, monthName } from "@/lib/fiscal-labels";
import { useFormat } from "@/lib/format-context";
import { CompanyTabs } from "./company-tabs";

const DAYS = Array.from({ length: 31 }, (_, index) => index + 1);
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

const fiscalYearPath = (orgSlug: string) => `/crm/${orgSlug}/settings/fiscal-year`;

function Page({ orgSlug, children }: { orgSlug: string; children: ReactNode }) {
  const copy = useSettingsLabel();
  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      <CompanyTabs orgSlug={orgSlug} active="Fiscal Year" />
      <div className="flex max-w-3xl flex-col items-start gap-5 p-6">
        <h2 className="text-xl font-semibold text-text">{copy("Fiscal Year")}</h2>
        {children}
      </div>
    </div>
  );
}

export function FiscalYearSummary({
  orgSlug,
  settings,
  updatedBy,
  updatedAt,
}: {
  orgSlug: string;
  settings: FiscalYearSettings;
  /** Name of the person; null when nobody has set it, or that person is gone. */
  updatedBy: string | null;
  updatedAt: string | null;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const language = useUiLanguage();
  const [preview, setPreview] = useState(false);
  const rows: [string, string][] = [
    [t("settings.fiscalYear.type"), t(`settings.fiscalYear.${settings.kind}`)],
    ...(settings.kind === "custom"
      ? [[t("settings.fiscalYear.format"), settings.format] as [string, string]]
      : []),
    [
      t("settings.fiscalYear.begins"),
      settings.kind === "custom"
        ? `${settings.startDay} ${monthName(settings.startMonth, language)}`
        : monthName(settings.startMonth, language),
    ],
    [
      t("settings.fiscalYear.setBy"),
      updatedAt
        ? t("settings.fiscalYear.setByAt", {
            name: updatedBy ?? "-",
            time: formatDateTime(updatedAt, format),
          })
        : t("settings.fiscalYear.notSet"),
    ],
  ];
  return (
    <Page orgSlug={orgSlug}>
      <p className="text-sm text-text-muted">{t("settings.fiscalYear.effect")}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-md">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-text-muted">{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex gap-3">
        <Link href={`${fiscalYearPath(orgSlug)}/edit`} variant="primary">
          {t("settings.fiscalYear.manage")}
        </Link>
        <Button variant="secondary" onPress={() => setPreview(true)}>
          {t("settings.fiscalYear.preview")}
        </Button>
      </div>
      {preview && <FiscalCalendar settings={settings} onClose={() => setPreview(false)} />}
    </Page>
  );
}

const inputOf = (settings: FiscalYearSettings): FiscalYearInput => {
  if (settings.kind === "standard") return settings;
  const { anchorYear: _, ...input } = settings;
  return input;
};

export function FiscalYearForm({
  orgSlug,
  settings,
  today,
  onPreview,
  onSave,
}: {
  orgSlug: string;
  settings: FiscalYearSettings;
  /** The current day in the organization's time zone. */
  today: string;
  /** Checks the fiscal year and counts the forecasts it would delete. */
  onPreview(input: FiscalYearInput): Promise<ActionState & { deletes?: number }>;
  onSave(input: FiscalYearInput, deletedForecasts: number): Promise<ActionState>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const language = useUiLanguage();
  const router = useRouter();
  const [draft, setDraft] = useState<FiscalYearInput>(() => inputOf(settings));
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const [pending, setPending] = useState(false);
  const formatId = useId();
  const [deletes, setDeletes] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [failure, setFailure] = useState<Extract<ActionState, { status: "error" }> | null>(null);
  const update = (next: FiscalYearInput) => {
    setFailure(null);
    setDraft(next);
  };
  const applied = anchoredFiscalYear(draft, settings, today);
  const quarter = fiscalSpanOf(applied, "quarter", today);
  const startDay = (month: number, day: number) => Math.min(day, daysInMonth(month));

  async function save(agreed?: number) {
    setPending(true);
    const effect = agreed === undefined ? await onPreview(draft).catch(() => null) : null;
    if (effect?.status === "success" && effect.deletes) {
      setPending(false);
      setDeletes(effect.deletes);
      return;
    }
    const result =
      effect?.status === "error" || (agreed === undefined && !effect)
        ? effect
        : await onSave(draft, agreed ?? 0).catch(() => null);
    setDeletes(null);
    setPending(false);
    if (result?.status === "success") {
      keep(draft);
      await unsaved.settle();
      router.push(fiscalYearPath(orgSlug));
      router.refresh();
      return;
    }
    setFailure(
      result?.status === "error" ? result : { status: "error", message: t("settings.saveError") },
    );
  }

  return (
    <Page orgSlug={orgSlug}>
      {unsaved.dialog}
      <form
        aria-label={t("settings.fiscalYear.manage")}
        className="flex w-full flex-col items-start gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <RadioGroup
          label={t("settings.fiscalYear.type")}
          description={t(`settings.fiscalYear.${draft.kind}Help`)}
          value={draft.kind}
          onChange={(kind) =>
            kind !== draft.kind &&
            update(
              kind === settings.kind
                ? inputOf(settings)
                : kind === "standard"
                  ? { kind, startMonth: draft.startMonth, yearName: draft.yearName }
                  : {
                      kind: "custom",
                      format: "4-4-5",
                      startMonth: draft.startMonth,
                      startDay: 1,
                      yearName: draft.yearName,
                      periodNumbers: "year",
                      surplusWeeks: [],
                    },
            )
          }
          options={(["standard", "custom"] as const).map((value) => ({
            value,
            label: t(`settings.fiscalYear.${value}`),
          }))}
        />
        {draft.kind === "custom" && (
          <div className="flex flex-col items-start gap-1">
            <label htmlFor={formatId}>{t("settings.fiscalYear.format")}</label>
            <select
              id={formatId}
              className={controlClass}
              value={draft.format}
              onChange={(event) =>
                update({
                  ...draft,
                  format: event.target.value as typeof draft.format,
                  surplusWeeks: [],
                })
              }
            >
              <optgroup label={t("settings.fiscalYear.quarterBased")}>
                {QUARTER_FORMATS.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </optgroup>
              <optgroup label={t("settings.fiscalYear.yearBased")}>
                {YEAR_FORMATS.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </optgroup>
            </select>
            <span className="text-sm text-text-muted">
              {(QUARTER_FORMATS as readonly string[]).includes(draft.format)
                ? t("settings.fiscalYear.quarterHelp", { weeks: draft.format })
                : t("settings.fiscalYear.yearHelp", { periods: draft.format })}
            </span>
          </div>
        )}
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1">
            {t(
              draft.kind === "custom"
                ? "settings.fiscalYear.startDate"
                : "settings.fiscalYear.begins",
            )}
          </legend>
          <span className="flex gap-2">
            {draft.kind === "custom" && (
              <select
                className={controlClass}
                aria-label={t("settings.fiscalYear.day")}
                value={draft.startDay}
                onChange={(event) =>
                  update({ ...draft, startDay: Number(event.target.value), surplusWeeks: [] })
                }
              >
                {DAYS.slice(0, daysInMonth(draft.startMonth)).map((day) => (
                  <option key={day}>{day}</option>
                ))}
              </select>
            )}
            <select
              className={controlClass}
              aria-label={t("settings.fiscalYear.startMonth")}
              value={draft.startMonth}
              onChange={(event) => {
                const startMonth = Number(event.target.value);
                update(
                  draft.kind === "custom"
                    ? {
                        ...draft,
                        startMonth,
                        startDay: startDay(startMonth, draft.startDay),
                        surplusWeeks: [],
                      }
                    : { ...draft, startMonth },
                );
              }}
            >
              {MONTHS.map((month) => (
                <option key={month} value={month}>
                  {monthName(month, language)}
                </option>
              ))}
            </select>
          </span>
        </fieldset>
        {(draft.kind === "custom" || namesYears(applied)) && (
          <RadioGroup
            label={t("settings.fiscalYear.yearName")}
            description={t("settings.fiscalYear.yearNameHelp", {
              from: formatDate(quarter.from, format),
              quarter: fiscalSpanLabel(quarter, applied, t, language),
            })}
            value={applied.yearName}
            onChange={(yearName) =>
              update({ ...draft, yearName: yearName === "end" ? "end" : "start" })
            }
            options={(["start", "end"] as const).map((value) => ({
              value,
              label: t(`settings.fiscalYear.${value}`),
              isDisabled: value === "end" && !namesYears(applied),
            }))}
          />
        )}
        {draft.kind === "custom" && applied.kind === "custom" && (
          <>
            <RadioGroup
              label={t("settings.fiscalYear.periodNumbers")}
              description={fiscalYear(applied, quarter.year)
                .quarters.flatMap((item) => item.periods)
                .map((period) => fiscalSpanLabel(period, applied, t, language))
                .join(", ")}
              value={draft.periodNumbers}
              onChange={(numbers) =>
                update({ ...draft, periodNumbers: numbers === "quarter" ? "quarter" : "year" })
              }
              options={[
                { value: "year", label: t("settings.fiscalYear.byYear") },
                { value: "quarter", label: t("settings.fiscalYear.byQuarter") },
              ]}
            />
            <SurplusWeeks
              settings={applied}
              today={today}
              errors={failure?.fieldErrors?.surplusWeeks}
              onChange={(surplusWeeks) => update({ ...draft, surplusWeeks })}
            />
          </>
        )}
        {failure && (
          <p role="alert" className="text-sm text-danger">
            {failure.message}
          </p>
        )}
        <div className="flex gap-3">
          <Button type="submit" isPending={pending} isDisabled={!changed}>
            {t("common.actions.save")}
          </Button>
          <Button
            variant="secondary"
            isDisabled={pending}
            onPress={() => router.push(fiscalYearPath(orgSlug))}
          >
            {t("common.actions.cancel")}
          </Button>
          <Button variant="secondary" onPress={() => setPreview(true)}>
            {t("settings.fiscalYear.preview")}
          </Button>
        </div>
      </form>
      {deletes !== null && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("settings.fiscalYear.deletesTitle")}
          message={t("settings.fiscalYear.deletes", { count: deletes })}
          confirmLabel={t("settings.fiscalYear.deletesConfirm")}
          cancelLabel={t("common.actions.cancel")}
          busy={pending}
          onOpenChange={(open) => !open && setDeletes(null)}
          onConfirm={() => save(deletes)}
        />
      )}
      {preview && <FiscalCalendar settings={applied} onClose={() => setPreview(false)} />}
    </Page>
  );
}

const YEARS_AHEAD = 10;

function SurplusWeeks({
  settings,
  today,
  errors,
  onChange,
}: {
  settings: Extract<FiscalYearSettings, { kind: "custom" }>;
  today: string;
  errors: readonly string[] | undefined;
  onChange(weeks: readonly SurplusWeek[]): void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [adding, setAdding] = useState(false);
  const { surplusWeeks } = settings;
  const spanOf = (week: SurplusWeek) => fiscalSpan(settings, "period", week.year, week.period);
  const label = (week: SurplusWeek) => fiscalSpanLabel(spanOf(week), settings, t, language);
  const current = fiscalSpanOf(settings, "year", today).year;
  const taken = new Set(surplusWeeks.map((week) => week.year));
  return (
    <section
      aria-label={t("settings.fiscalYear.surplus")}
      className="flex flex-col items-start gap-2"
    >
      <h3 className="font-semibold">{t("settings.fiscalYear.surplus")}</h3>
      <p className="text-sm text-text-muted">{t("settings.fiscalYear.surplusHelp")}</p>
      <ul className="flex flex-wrap gap-2">
        {surplusWeeks.map((week) => (
          <li
            key={week.year}
            className="flex items-center gap-1 rounded-md border border-border px-3 py-1"
          >
            {label(week)}
            {spanOf(week).to >= today && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("settings.fiscalYear.removeSurplus", { period: label(week) })}
                onPress={() => onChange(surplusWeeks.filter((other) => other !== week))}
              >
                <Icons.close className="size-4" aria-hidden />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {adding ? (
        <select
          className={controlClass}
          aria-label={t("settings.fiscalYear.surplusFor")}
          value=""
          onChange={(event) => {
            const [year, period] = event.target.value.split(":").map(Number);
            setAdding(false);
            if (year && period) onChange([...surplusWeeks, { year, period }]);
          }}
        >
          <option value="">{t("settings.fiscalYear.surplusFor")}</option>
          {Array.from({ length: YEARS_AHEAD + 1 }, (_, index) => current + index)
            .filter((year) => !taken.has(year))
            .flatMap((year) =>
              fiscalYear(settings, year)
                .quarters.flatMap((quarter) => quarter.periods)
                .filter((period) => period.to >= today)
                .map((period) => (
                  <option key={`${year}:${period.number}`} value={`${year}:${period.number}`}>
                    {fiscalSpanLabel(period, settings, t, language)}
                  </option>
                )),
            )}
        </select>
      ) : (
        <Button variant="secondary" onPress={() => setAdding(true)}>
          {t("settings.fiscalYear.addSurplus")}
        </Button>
      )}
      {errors?.map((message) => (
        <p key={message} role="alert" className="text-sm text-danger">
          {message}
        </p>
      ))}
    </section>
  );
}

/** One fiscal year at a time with the days of its quarters and periods. */
function FiscalCalendar({ settings, onClose }: { settings: FiscalYearSettings; onClose(): void }) {
  const t = useUiTranslations();
  const format = useFormat();
  const language = useUiLanguage();
  const titleId = useId();
  const [year, setYear] = useState(
    () => fiscalSpanOf(settings, "year", zonedDay(new Date(), format.timeZone)).year,
  );
  const shown = fiscalYear(settings, year);
  const days = ({ from, to }: { from: string; to: string }) =>
    `${formatDate(from, format)} – ${formatDate(to, format)}`;
  const weeks = ({ from, to }: { from: string; to: string }) =>
    formatNumber((Date.parse(to) - Date.parse(from)) / 604_800_000 + 1 / 7, {
      ...format,
      maximumFractionDigits: 1,
    });
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onClose()}
      panelStyle={{ width: "min(640px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="space-y-4 p-6">
        <header className="flex items-center gap-3">
          <h2 id={titleId} className="mr-auto text-xl font-semibold">
            {t("settings.fiscalYear.preview")}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("settings.fiscalYear.previousYear")}
            onPress={() => setYear(year - 1)}
          >
            <Icons.chevronLeft className="size-4" aria-hidden />
          </Button>
          <strong>{fiscalSpanLabel(shown, settings, t, language)}</strong>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("settings.fiscalYear.nextYear")}
            onPress={() => setYear(year + 1)}
          >
            <Icons.chevronRight className="size-4" aria-hidden />
          </Button>
        </header>
        <table className="w-full text-left text-md">
          <thead className="border-b border-border text-sm text-text-muted">
            <tr>
              <th className="py-2 font-normal">{t("settings.fiscalYear.period")}</th>
              <th className="py-2 font-normal">{t("settings.fiscalYear.days")}</th>
              <th className="py-2 text-right font-normal">{t("settings.fiscalYear.weeks")}</th>
            </tr>
          </thead>
          {shown.quarters.map((quarter) => (
            <tbody key={quarter.number}>
              {[quarter, ...quarter.periods].map((span) => (
                <tr
                  key={`${span.unit}${span.number}`}
                  className={
                    span.unit === "quarter" ? "bg-bg font-semibold" : "border-b border-border"
                  }
                >
                  <th
                    scope="row"
                    className={`py-2 font-[inherit] ${span.unit === "quarter" ? "pl-2" : "pl-6"}`}
                  >
                    {fiscalSpanLabel(span, settings, t, language)}
                  </th>
                  <td>{days(span)}</td>
                  <td className="text-right">{weeks(span)}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
        <footer className="flex justify-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
