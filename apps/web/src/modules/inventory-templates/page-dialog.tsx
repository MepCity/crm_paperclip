"use client";

import { AMOUNT_FORMATS, type AmountFormat } from "@crm/core/format";
import {
  contentWidth,
  MARGIN_MAX,
  PAPER,
  type PageSetup,
  type TemplateDefinition,
} from "@crm/core/inventory-templates/model";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { NumberField } from "@/components/ui/number-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import { Choice, ColorField } from "@/modules/email-templates/block-settings";

/** Less room than this holds no product table. */
const NARROW = 240;

/** Paper, margins and the look of the text; every change shows on the page at once. */
export function PageDialog({
  definition,
  onChange,
  onClose,
}: {
  definition: TemplateDefinition;
  onChange: (change: (definition: TemplateDefinition) => TemplateDefinition, what?: string) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const { page } = definition;
  const set = (values: Partial<PageSetup>) =>
    onChange(
      (current) => ({ ...current, page: { ...current.page, ...values } }),
      `page:${Object.keys(values).join()}`,
    );
  return (
    <DialogFrame title={t("inventoryTemplates.page.title")} onClose={onClose}>
      <div className="grid grid-cols-2 gap-4 overflow-y-auto p-1">
        <Choice
          label={t("inventoryTemplates.page.paper")}
          options={Object.keys(PAPER).map((id) => ({ id, name: id }))}
          value={page.paper}
          onChange={(paper) => set({ paper: paper as PageSetup["paper"] })}
        />
        <Choice
          label={t("inventoryTemplates.page.orientation")}
          options={(["portrait", "landscape"] as const).map((id) => ({
            id,
            name: t(`inventoryTemplates.page.${id}`),
          }))}
          value={page.landscape ? "landscape" : "portrait"}
          onChange={(id) => set({ landscape: id === "landscape" })}
        />
        <fieldset className="col-span-2 grid grid-cols-4 gap-3">
          <legend className="record-label text-md">{t("inventoryTemplates.page.margins")}</legend>
          {(["top", "right", "bottom", "left"] as const).map((side) => (
            <NumberField
              key={side}
              label={t(`inventoryTemplates.page.${side}`)}
              minValue={0}
              maxValue={MARGIN_MAX}
              value={page.margins[side]}
              onChange={(value) =>
                set({ margins: { ...page.margins, [side]: Number.isFinite(value) ? value : 0 } })
              }
            />
          ))}
        </fieldset>
        {contentWidth(page) < NARROW ? (
          <p role="alert" className="col-span-2 text-sm text-danger">
            {t("inventoryTemplates.page.tooNarrow")}
          </p>
        ) : null}
        <NumberField
          label={t("inventoryTemplates.page.textSize")}
          minValue={8}
          maxValue={24}
          value={page.textSize}
          onChange={(textSize) => set({ textSize: Math.round(textSize) || 13 })}
        />
        <ColorField
          label={t("inventoryTemplates.page.color")}
          value={page.color}
          onChange={(color) => set({ color })}
        />
        <div className="col-span-2">
          <Choice
            label={t("inventoryTemplates.page.amountFormat")}
            options={AMOUNT_FORMATS.map((id) => ({
              id,
              name: t(`inventoryTemplates.page.amountFormats.${id}`),
            }))}
            value={page.amountFormat ?? "crm"}
            onChange={(amountFormat) => set({ amountFormat: amountFormat as AmountFormat })}
          />
        </div>
        {definition.kind === "design" ? (
          <>
            <Choice
              label={t("inventoryTemplates.headerOn")}
              options={(["all", "first"] as const).map((id) => ({
                id,
                name: t(`inventoryTemplates.on.${id}`),
              }))}
              value={definition.headerOn}
              onChange={(headerOn) =>
                onChange((current) => ({ ...current, headerOn }) as TemplateDefinition)
              }
            />
            <Choice
              label={t("inventoryTemplates.footerOn")}
              options={(["all", "last"] as const).map((id) => ({
                id,
                name: t(`inventoryTemplates.on.${id}`),
              }))}
              value={definition.footerOn}
              onChange={(footerOn) =>
                onChange((current) => ({ ...current, footerOn }) as TemplateDefinition)
              }
            />
          </>
        ) : (
          <Checkbox
            label={t("inventoryTemplates.page.numbers")}
            isSelected={definition.numbers}
            onChange={(numbers) =>
              onChange((current) => ({ ...current, numbers }) as TemplateDefinition)
            }
          />
        )}
      </div>
      <div className="flex justify-end">
        <Button size="record" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}
