import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { CustomizationService, type InMemorySchemaCoordinator } from "@crm/core/customization";
import { maskedFieldsOf } from "@crm/core/masking";
import { fieldUses } from "@crm/core/records/field-uses";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "@crm/core/records/fixture/metadata-projection";
import { GlobalSetService } from "@crm/core/records/global-set-service";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { requestLanguage } from "@/i18n/request";
import { READY_MADE_REPORTS } from "@/modules/reports/ready-made";
import { moduleNameGuard } from "./made-modules";

async function readyReports() {
  const t = translator(await requestLanguage());
  return new Map(
    READY_MADE_REPORTS.map(({ id, input }) => [
      id,
      { name: t(`reports.readyMade.${id}` as MessageKey), module: input.module },
    ]),
  );
}

/** The process-wide coordinator of fields, layouts and record writes (ADR 0011, ADR 0020). */
export const getCustomizationCoordinator = (): InMemorySchemaCoordinator =>
  fixtureSchemaCoordinator();

/** What names a field, or only what uses one of these values of it. */
const usesOf = (ctx: OrgContext) => (module: string, fieldId: string, values?: readonly string[]) =>
  fieldUses(ctx, module, fieldId, { readyReports, ...(values ? { values } : {}) });

export const getGlobalSetService = (ctx: OrgContext): GlobalSetService =>
  new GlobalSetService(ctx, getAccessSnapshot, { usesOf: usesOf(ctx) });

export function getCustomizationService(ctx: OrgContext): CustomizationService {
  return new CustomizationService(
    ctx,
    fixtureCustomizationPort(),
    true,
    undefined,
    getAccessSnapshot,
    moduleNameGuard(ctx.orgId),
    usesOf(ctx),
    (module) => maskedFieldsOf(ctx, module),
    (module) => getGlobalSetService(ctx).prepareFieldSets(module),
  );
}
