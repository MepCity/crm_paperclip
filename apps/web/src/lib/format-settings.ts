import { type FormatOptions, formatOptionsFromOrganization } from "@crm/core/format";
import { fixtureCompanyDetailsPort } from "@/modules/settings-company/fixture-port";
import type { CompanyDetailsPort } from "@/modules/settings-company/port";
import { DEFAULT_FORMAT } from "./locale";

function inZone(format: FormatOptions, timeZone: string | undefined): FormatOptions {
  return timeZone && timeZone !== format.timeZone ? { ...format, timeZone } : format;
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
    return inZone(settings ? formatOptionsFromOrganization(settings) : DEFAULT_FORMAT, timeZone);
  } catch {
    return inZone(DEFAULT_FORMAT, timeZone);
  }
}
