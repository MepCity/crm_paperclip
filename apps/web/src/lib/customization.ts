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
import { layoutSectionLabel } from "@/i18n/name-translations";
import { requestLanguage } from "@/i18n/request";
import { resolveLanguage } from "@/i18n/resolve-language";
import { moduleEntry } from "@/modules/directory";
import { standardRelatedListModule } from "@/modules/related-list-catalogue";
import { READY_MADE_REPORTS } from "@/modules/reports/ready-made";
import { personLanguage } from "@/server/personal-settings/language";
import { shownTranslations } from "@/server/translations/shown-names";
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
    async (module) => {
      const preferred = ctx.userId ? await personLanguage(ctx.userId) : resolveLanguage(undefined);
      const languages = [preferred, preferred === "tr" ? "en" : "tr"] as const;
      return Promise.all(
        languages.map(async (language) => {
          const t = translator(language);
          const names = await shownTranslations(ctx, language);
          return (name: string) =>
            layoutSectionLabel(names, module, name, language, t).trim().toLocaleLowerCase(language);
        }),
      );
    },
    {
      standardModule: standardRelatedListModule,
      nameField: (module) => moduleEntry(module)?.list.linkField,
    },
  );
}
