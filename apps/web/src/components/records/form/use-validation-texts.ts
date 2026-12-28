"use client";

import { useMemo } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { oversizedNumber, type ValidationTexts } from "./form-validation";

/** Client-side validation sentences in the interface language. */
export function useValidationTexts(): ValidationTexts {
  const language = useUiLanguage();
  const t = useUiTranslations();
  const format = useFormat();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` changes identity every render; the language decides its output.
  return useMemo(
    () => ({
      empty: (label) => t("records.form.fieldRequired", { field: label }),
      format: (label) => t("recordUi.validation.invalidValue", { field: label }),
      uploading: (label) => t("recordUi.files.wait", { field: label }),
      numberTooLarge: (value, field) =>
        oversizedNumber(value, field, format)
          ? t("serverErrors.messages.numberTooLarge")
          : undefined,
      lookup: (label) => t("recordUi.validation.chooseExistingRecord", { field: label }),
    }),
    [language, format],
  );
}
