import {
  type EligibleField,
  getEligibleFieldsForModule,
  systemOrgContext,
  type WebformField,
  type WebformModule,
} from "@crm/core";
import { optionTexts, translatedField } from "@/i18n/name-translations";
import type { UiLanguage } from "@/i18n/resolve-language";
import { shownTranslations } from "@/server/translations/names";

/** The fields of a published web form, with the names and options the visitor's language has. */
export async function publicFormFields(
  form: { organizationId: string; module: WebformModule },
  fields: readonly WebformField[],
  language: UiLanguage,
): Promise<{ fields: WebformField[]; eligibleFields: EligibleField[] }> {
  const { organizationId, module } = form;
  const ctx = systemOrgContext(organizationId);
  const [eligible, names] = await Promise.all([
    getEligibleFieldsForModule(ctx, module),
    shownTranslations(ctx, language),
  ]);
  const labels = new Map(eligible.map((field) => [field.apiName, field]));
  return {
    // A label the administrator typed on the form stays as it is.
    fields: fields.map((field) => {
      const stock = labels.get(field.fieldApiName);
      const label =
        stock && [stock.label, stock.apiName].includes(field.label)
          ? translatedField(names, module, stock)
          : undefined;
      return label === undefined ? field : { ...field, label };
    }),
    eligibleFields: eligible.map((field) => {
      const textFor = field.picklistOptions && optionTexts(names, language, module, field.apiName);
      return textFor
        ? {
            ...field,
            picklistOptions: field.picklistOptions?.map((option) => ({
              ...option,
              displayValue: textFor(option) ?? option.displayValue,
            })),
          }
        : field;
    }),
  };
}
