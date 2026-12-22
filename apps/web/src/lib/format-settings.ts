import {
  type FormatOptions,
  formatOptionsFromOrganization,
  type PersonalFormat,
  withPersonalFormat,
} from "@crm/core/format";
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
  ctx: { timeZone?: string; format?: PersonalFormat },
  port?: CompanyDetailsPort,
): Promise<FormatOptions> {
  return withPersonalFormat(await loadOrganizationFormat(ctx.timeZone, port), ctx.format);
}
