import {
  type FiscalSpan,
  type FiscalYearSettings,
  fiscalYearNumber,
  isCalendarFiscalYear,
  quarterOfPeriod,
} from "@crm/core/format";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";

type Translate = (key: MessageKey, values?: MessageValues) => string;

export const monthName = (month: number, language: string | undefined, year?: number) =>
  new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-US", {
    month: "long",
    ...(year === undefined ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year ?? 2026, month - 1, 1)));

/** How a fiscal year, quarter or period is called: "FY 2026", "Q1 2026", "P1 2026", "May 2026". */
export function fiscalSpanLabel(
  span: Pick<FiscalSpan, "unit" | "year" | "number" | "from">,
  settings: FiscalYearSettings,
  t: Translate,
  language?: string,
): string {
  // Text, so that no language groups the digits of a year.
  const year = String(fiscalYearNumber(settings, span.year));
  if (span.unit === "year")
    return isCalendarFiscalYear(settings) ? year : t("reports.fiscalYearLabel", { year });
  if (span.unit === "quarter") return t("reports.quarterLabel", { quarter: span.number, year });
  if (settings.kind === "standard")
    return monthName(Number(span.from.slice(5, 7)), language, Number(span.from.slice(0, 4)));
  if (settings.periodNumbers === "year")
    return t("reports.periodLabel", { period: span.number, year });
  const { quarter, number } = quarterOfPeriod(settings, span.number);
  return t("reports.quarterPeriodLabel", { quarter, period: number, year });
}
