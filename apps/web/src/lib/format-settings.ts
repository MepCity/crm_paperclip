import {
  type FormatOptions,
  formatOptionsFromOrganization,
  type PersonalFormat,
  withPersonalFormat,
} from "@crm/core/format";
import type { OrgContext } from "@crm/core/records";
import { readCurrencies } from "@crm/core/records/currency-service";
import { requestLanguage } from "@/i18n/request";
import { fixtureCompanyDetailsPort } from "@/modules/settings-company/fixture-port";
import type { CompanyDetailsPort } from "@/modules/settings-company/port";
import { DEFAULT_FORMAT } from "./locale";

function inZone(format: FormatOptions, timeZone: string | undefined): FormatOptions {
  return timeZone && timeZone !== format.timeZone ? { ...format, timeZone } : format;
}

/** Server-rendered month and weekday names follow the signed-in user's interface language. */
async function withLanguage(format: FormatOptions): Promise<FormatOptions> {
  try {
    const language = await requestLanguage();
    return { ...format, language };
  } catch {
    return format;
  }
}

/**
 * Format options of the organization, read from the company-settings port. A missing or
 * unreadable setting falls back to `DEFAULT_FORMAT` without an error.
 * `timeZone` is the zone of the signed-in user's organization context.
 */
export async function loadOrganizationFormat(
  timeZone: string | undefined,
  port: CompanyDetailsPort = fixtureCompanyDetailsPort,
): Promise<FormatOptions> {
  try {
    const settings = await port.readOrganizationFormat();
    return withLanguage(
      inZone(settings ? formatOptionsFromOrganization(settings) : DEFAULT_FORMAT, timeZone),
    );
  } catch {
    return withLanguage(inZone(DEFAULT_FORMAT, timeZone));
  }
}

/**
 * Format options of the signed-in user: the organization's, with the user's own choices from
 * Personal Settings on top. Text written for other people (mail, public pages) keeps
 * `loadOrganizationFormat`.
 */
export async function loadUserFormat(
  ctx: OrgContext & { format?: PersonalFormat },
  port?: CompanyDetailsPort,
): Promise<FormatOptions> {
  const [format, currencies] = await Promise.all([
    loadOrganizationFormat(ctx.timeZone, port),
    loadCurrencyFormats(ctx),
  ]);
  return {
    ...withPersonalFormat(format, ctx.format),
    ...currencies,
    ...(ctx.fiscalYear ? { fiscalYear: ctx.fiscalYear } : {}),
  };
}

/** The organization's currencies; nothing until the home currency is confirmed. */
export async function loadCurrencyFormats(
  ctx: OrgContext,
): Promise<Pick<FormatOptions, "currencies" | "homeCurrency">> {
  const { confirmed, home, currencies } = await readCurrencies(ctx);
  if (!confirmed) return {};
  return {
    homeCurrency: home.isoCode,
    currencies: Object.fromEntries(
      currencies.map(({ isoCode, symbol, prefixSymbol, decimalPlaces, exchangeRate, isActive }) => [
        isoCode,
        { symbol, prefixSymbol, decimalPlaces, exchangeRate, isActive },
      ]),
    ),
  };
}
