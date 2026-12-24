"use client";

import { WEBFORM_FONTS, type WebformStyle } from "@crm/core/webforms/ab-model";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";

/** What the public page has while nothing is chosen. */
const STOCK = { background: "#f8fafc", button: "#2563eb" } as const;

/** Font and colours of the public page of a form, or of a variant of it. */
export function WebformStyleFields({
  value,
  onChange,
  isDisabled = false,
}: {
  value: WebformStyle;
  onChange: (value: WebformStyle) => void;
  isDisabled?: boolean;
}) {
  const t = useUiTranslations();
  const id = useId();
  return (
    <div className="flex flex-wrap items-end gap-6">
      <div className="w-48">
        <Select
          label={t("modules.webforms.style.font")}
          items={WEBFORM_FONTS.map((font) => ({ id: font }))}
          selectedKey={value.font ?? "system"}
          onSelectionChange={(font) =>
            onChange({
              ...value,
              font: font === "system" ? undefined : (font as WebformStyle["font"]),
            })
          }
          isDisabled={isDisabled}
        >
          {(item) => (
            <SelectItem id={item.id}>{t(`modules.webforms.style.fonts.${item.id}`)}</SelectItem>
          )}
        </Select>
      </div>
      {(["background", "button"] as const).map((part) => (
        <div key={part} className="flex flex-col gap-1">
          <label htmlFor={`${id}-${part}`} className="text-md text-text">
            {t(`modules.webforms.style.${part}`)}
          </label>
          <div className="flex items-center gap-2">
            <input
              id={`${id}-${part}`}
              type="color"
              value={value[part] ?? STOCK[part]}
              disabled={isDisabled}
              onChange={(event) => onChange({ ...value, [part]: event.target.value })}
              className="h-8 w-12 rounded-md border border-border bg-surface p-0.5"
            />
            {value[part] && !isDisabled ? (
              <Button
                variant="ghost"
                size="sm"
                onPress={() => onChange({ ...value, [part]: undefined })}
              >
                {t("modules.webforms.style.reset")}
              </Button>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
