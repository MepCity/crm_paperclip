import type { Forecast } from "@crm/core/forecasts";
import type {
  ForecastCategory,
  ForecastHierarchy,
  ForecastMeasure,
  ForecastSettingsInput,
} from "@crm/core/forecasts/model";
import { type ForecastNode, forecastNodes } from "@crm/core/forecasts/tree";
import {
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalSpan,
  formatCurrency,
  formatNumber,
  formatPercent,
} from "@crm/core/format";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { fiscalSpanLabel } from "@/lib/fiscal-labels";
import { useFormat } from "@/lib/format-context";

type Spanned = Pick<Forecast, "unit" | "year" | "number">;

/** Texts and numbers of forecasts in the viewer's language and the organization's notation. */
export function useForecastLabels() {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const fiscalYear: FiscalYearSettings = format.fiscalYear ?? CALENDAR_FISCAL_YEAR;
  const span = ({ unit, year, number }: Spanned) =>
    fiscalSpanLabel(fiscalSpan(fiscalYear, unit, year, number), fiscalYear, t, language);
  return {
    t,
    format,
    fiscalYear,
    span,
    year: (year: number) =>
      fiscalSpanLabel(fiscalSpan(fiscalYear, "year", year, 1), fiscalYear, t, language),
    title: (forecast: Spanned & { name: string }) => `${forecast.name} ${span(forecast)}`.trim(),
    unit: (unit: Spanned["unit"]) =>
      t(
        unit === "quarter"
          ? "forecasts.unit.quarter"
          : fiscalYear.kind === "standard"
            ? "forecasts.unit.month"
            : "forecasts.unit.period",
      ),
    /** Names the choice of one period among those of a year. */
    which: (unit: Spanned["unit"]) =>
      t(
        unit === "quarter"
          ? "forecasts.which.quarter"
          : fiscalYear.kind === "standard"
            ? "forecasts.which.month"
            : "forecasts.which.period",
      ),
    category: (id: ForecastCategory, names: ForecastSettingsInput["categories"]) =>
      (id !== "closed" && id !== "omitted" && names[id]) || t(`forecasts.category.${id}`),
    node: (node: Pick<ForecastNode, "kind" | "name">) =>
      node.kind === "role" || node.kind === "user"
        ? node.name
        : node.kind === "team"
          ? t("forecasts.team", { name: node.name })
          : t(`forecasts.${node.kind}`),
    /** Names the rows of a forecast: territories, teams or roles, with their people. */
    rows: (hierarchy: ForecastHierarchy | undefined, root: ForecastNode) =>
      t(
        hierarchy === "territories"
          ? "forecasts.territoryRow"
          : [...forecastNodes(root)].some(({ kind }) => kind === "team")
            ? "forecasts.teamRow"
            : "forecasts.row",
      ),
    amount: (value: number, measure: ForecastMeasure, currency: string) =>
      measure === "revenue"
        ? formatCurrency(value, currency, format)
        : formatNumber(value, { ...format, maximumFractionDigits: 0 }),
    percent: (part: number, whole: number | null) =>
      whole ? formatPercent(part / whole, { ...format, maximumFractionDigits: 1 }) : "–",
  };
}
export type ForecastLabels = ReturnType<typeof useForecastLabels>;
