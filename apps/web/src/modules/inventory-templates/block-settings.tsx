"use client";

import {
  type BlockOf,
  PRODUCT_COLUMNS,
  PRODUCT_NAME_COLUMN,
  type ProductColumn,
  type TemplateBlock,
  TOTAL_ROWS,
} from "@crm/core/inventory-templates/model";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { NumberField } from "@/components/ui/number-field";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { setColumnCount } from "@/modules/email-templates/block-list";
import { Choice, ColorField } from "@/modules/email-templates/block-settings";
import { useImageUpload } from "@/modules/email-templates/image-dialog";
import { COLUMN_TITLES, TOTAL_LABELS } from "./labels";
import { resizeTable } from "./new-block";
import type { InventoryTemplatesPort, TemplateField } from "./port";

const UPLOAD = {
  // The two kinds of images a PDF can hold.
  types: ["image/png", "image/jpeg"],
  refused: "inventoryTemplates.imageRefused",
} as const;

export const columnName = (t: (key: MessageKey) => string, field: ProductColumn) =>
  t(field === "Sequence_Number" ? "inventoryTemplates.columnNames.number" : COLUMN_TITLES[field]);

/** What can be set on the chosen block; texts are written in place. */
export function InventoryBlockSettings({
  port,
  block,
  hasLogo,
  fieldName,
  onLogo,
  onAskField,
  onChange,
}: {
  port: InventoryTemplatesPort;
  block: TemplateBlock;
  hasLogo: boolean;
  fieldName: (path: string) => string;
  onLogo: (hasLogo: boolean) => void;
  onAskField: (insert: (field: TemplateField) => void) => void;
  onChange: (change: (block: TemplateBlock) => TemplateBlock, what?: string) => void;
}) {
  const t = useUiTranslations();
  /** Changes the block as it is by then: an upload or a dialog may have taken a while. */
  const set = (values: Partial<Record<string, unknown>>) =>
    onChange(
      (current) => ({ ...current, ...values }) as TemplateBlock,
      `${block.id}:${Object.keys(values).join()}`,
    );
  const width = (value: number, min: number, max: number) => (
    <NumberField
      label={t("inventoryTemplates.settings.width")}
      minValue={min}
      maxValue={max}
      formatOptions={{ maximumFractionDigits: 0 }}
      value={value}
      onChange={(next) => set({ width: Math.round(next) || min })}
    />
  );
  return (
    <section
      aria-label={t("modules.templates.blocks.settings")}
      className="max-h-[calc(100vh-5rem)] space-y-4 overflow-y-auto border border-border bg-surface p-4"
    >
      <h3 className="font-semibold">{t(`inventoryTemplates.blocks.${block.type}`)}</h3>
      {block.type === "image" ? (
        <ImageSettings port={port} block={block} set={set} onChange={onChange} />
      ) : null}
      {block.type === "logo" ? (
        <LogoSettings port={port} hasLogo={hasLogo} onLogo={onLogo} />
      ) : null}
      {block.type === "field" ? (
        <>
          <div className="space-y-1">
            <p className="record-label text-md">{t("inventoryTemplates.settings.field")}</p>
            <p className="font-semibold">{fieldName(block.field)}</p>
            <Button
              variant="secondary"
              size="sm"
              onPress={() =>
                onAskField(({ module, name }) => set({ field: `${module}.${name}`, text: "" }))
              }
            >
              {t("inventoryTemplates.settings.chooseField")}
            </Button>
          </div>
          <Choice
            label={t("inventoryTemplates.settings.label")}
            options={(["none", "before", "above"] as const).map((id) => ({
              id,
              name: t(`inventoryTemplates.settings.labels.${id}`),
            }))}
            value={block.label}
            onChange={(label) => set({ label })}
          />
          {block.label === "none" ? null : (
            <TextField
              label={t("inventoryTemplates.settings.ownLabel")}
              description={t("inventoryTemplates.settings.ownLabelHint")}
              maxLength={200}
              value={block.text}
              onChange={(text) => set({ text })}
            />
          )}
          <Checkbox
            label={t("inventoryTemplates.settings.keepEmpty")}
            isSelected={block.keepEmpty}
            onChange={(keepEmpty) => set({ keepEmpty })}
          />
        </>
      ) : null}
      {block.type === "address" ? (
        <>
          <Choice
            label={t("inventoryTemplates.settings.address")}
            options={[
              { id: "Billing", name: t("inventoryTemplates.settings.billing") },
              { id: "Shipping", name: t("inventoryTemplates.settings.shipping") },
            ]}
            value={block.address}
            onChange={(address) => set({ address })}
          />
          <TextField
            label={t("inventoryTemplates.settings.ownTitle")}
            maxLength={200}
            value={block.text}
            onChange={(text) => set({ text })}
          />
        </>
      ) : null}
      {block.type === "table" ? <TableSettings block={block} set={set} /> : null}
      {block.type === "products" ? <ProductSettings block={block} set={set} /> : null}
      {block.type === "totals" ? (
        <>
          <fieldset className="space-y-2">
            <legend className="record-label text-md">
              {t("inventoryTemplates.settings.totalRows")}
            </legend>
            {TOTAL_ROWS.map((row) => {
              const isShown = block.rows.includes(row);
              return (
                <Checkbox
                  key={row}
                  label={t(TOTAL_LABELS[row])}
                  isSelected={isShown}
                  // A block without any row would print nothing.
                  isDisabled={isShown && block.rows.length === 1}
                  onChange={(shown) =>
                    set({
                      rows: TOTAL_ROWS.filter((name) =>
                        name === row ? shown : block.rows.includes(name),
                      ),
                    })
                  }
                />
              );
            })}
          </fieldset>
          <Checkbox
            label={t("inventoryTemplates.settings.keepZero")}
            isSelected={block.keepZero}
            onChange={(keepZero) => set({ keepZero })}
          />
          {width(block.width, 100, 1000)}
        </>
      ) : null}
      {block.type === "signature" ? (
        <>
          <TextField
            label={t("inventoryTemplates.settings.signatureText")}
            maxLength={200}
            value={block.text}
            onChange={(text) => set({ text })}
          />
          {width(block.width, 60, 800)}
        </>
      ) : null}
      {block.type === "image" || block.type === "logo" ? width(block.width, 10, 2000) : null}
      {block.type === "line" ? (
        <>
          <ColorField
            label={t("inventoryTemplates.settings.color")}
            value={block.color}
            onChange={(color) => set({ color })}
          />
          <NumberField
            label={t("inventoryTemplates.settings.thickness")}
            minValue={1}
            maxValue={10}
            value={block.thickness}
            onChange={(thickness) => set({ thickness: Math.round(thickness) || 1 })}
          />
        </>
      ) : null}
      {block.type === "spacer" ? (
        <NumberField
          label={t("modules.templates.blocks.height")}
          minValue={4}
          maxValue={400}
          value={block.height}
          onChange={(height) => set({ height: Math.round(height) || 4 })}
        />
      ) : null}
      {block.type === "columns" ? (
        <Choice
          label={t("modules.templates.blocks.columnCount")}
          options={[2, 3, 4].map((count) => ({ id: String(count), name: String(count) }))}
          value={String(block.columns.length)}
          onChange={(count) =>
            onChange((current) =>
              current.type === "columns" ? setColumnCount(current, Number(count)) : current,
            )
          }
        />
      ) : null}
      {["columns", "line", "spacer", "pageBreak", "products"].includes(block.type) ? null : (
        <Choice
          label={t("modules.templates.blocks.align")}
          options={(["left", "center", "right"] as const).map((id) => ({
            id,
            name: t(`modules.templates.blocks.${id}`),
          }))}
          value={block.align}
          onChange={(align) => set({ align })}
        />
      )}
      {block.type === "spacer" || block.type === "pageBreak" ? null : (
        <>
          <Choice
            label={t("modules.templates.blocks.spacing")}
            options={(["none", "small", "medium", "large"] as const).map((id) => ({
              id,
              name: t(`modules.templates.blocks.spacings.${id}`),
            }))}
            value={block.space}
            onChange={(space) => set({ space })}
          />
          <ColorField
            label={t("modules.templates.blocks.background")}
            value={block.background}
            onChange={(background) => set({ background })}
            canClear
          />
        </>
      )}
    </section>
  );
}

type Set = (values: Partial<Record<string, unknown>>) => void;

function ImageSettings({
  port,
  block,
  set,
  onChange,
}: {
  port: InventoryTemplatesPort;
  block: BlockOf<"image">;
  set: Set;
  onChange: (change: (block: TemplateBlock) => TemplateBlock) => void;
}) {
  const t = useUiTranslations();
  const upload = useImageUpload(
    port,
    (imageId, file, width) =>
      onChange((current) =>
        current.type === "image"
          ? {
              ...current,
              imageId,
              alt: current.alt || file.name.replace(/\.\w+$/, ""),
              width: Math.max(10, Math.min(current.width, width ?? current.width)),
            }
          : current,
      ),
    UPLOAD,
  );
  return (
    <>
      {upload.button}
      <ErrorText error={upload.error} />
      <TextField
        label={t("modules.templates.imageAlt")}
        maxLength={300}
        value={block.alt}
        onChange={(alt) => set({ alt })}
      />
    </>
  );
}

function LogoSettings({
  port,
  hasLogo,
  onLogo,
}: {
  port: InventoryTemplatesPort;
  hasLogo: boolean;
  onLogo: (hasLogo: boolean) => void;
}) {
  const t = useUiTranslations();
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, setPending] = useState(false);
  const upload = useImageUpload(
    {
      async uploadImage(file) {
        await port.uploadLogo(file);
        return { imageId: "logo" };
      },
    },
    () => {
      setError(null);
      onLogo(true);
    },
    {
      ...UPLOAD,
      label: hasLogo
        ? "inventoryTemplates.settings.replaceLogo"
        : "inventoryTemplates.settings.uploadLogo",
      inputLabel: "inventoryTemplates.settings.logoFile",
    },
  );
  async function remove() {
    setPending(true);
    try {
      await port.removeLogo();
      setError(null);
      onLogo(false);
    } catch (failure) {
      setError(documentErrorKey(failure));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <p className="text-sm text-text-muted">{t("inventoryTemplates.settings.logoHint")}</p>
      <div className="flex flex-wrap gap-2">
        {upload.button}
        {hasLogo ? (
          <Button variant="ghost" size="sm" isPending={pending} onPress={() => void remove()}>
            {t("inventoryTemplates.settings.removeLogo")}
          </Button>
        ) : null}
      </div>
      <ErrorText error={upload.error ?? error} />
    </>
  );
}

function TableSettings({ block, set }: { block: BlockOf<"table">; set: Set }) {
  const t = useUiTranslations();
  const { rows } = block;
  const columns = rows[0]?.length ?? 1;
  return (
    <>
      <NumberField
        label={t("inventoryTemplates.settings.rows")}
        minValue={1}
        maxValue={100}
        value={rows.length}
        onChange={(count) => set({ rows: resizeTable(rows, Math.round(count) || 1, columns) })}
      />
      <NumberField
        label={t("inventoryTemplates.settings.columns")}
        minValue={1}
        maxValue={12}
        value={columns}
        onChange={(count) => set({ rows: resizeTable(rows, rows.length, Math.round(count) || 1) })}
      />
      <Checkbox
        label={t("inventoryTemplates.settings.header")}
        isSelected={block.header}
        onChange={(header) => set({ header })}
      />
      <Checkbox
        label={t("inventoryTemplates.settings.tableBorders")}
        isSelected={block.borders}
        onChange={(borders) => set({ borders })}
      />
    </>
  );
}

function ProductSettings({ block, set }: { block: BlockOf<"products">; set: Set }) {
  const t = useUiTranslations();
  const { columns } = block;
  const missing = PRODUCT_COLUMNS.filter((name) => !columns.some(({ field }) => field === name));
  function move(at: number, step: 1 | -1) {
    const next = [...columns];
    const [column] = next.splice(at, 1);
    if (column) next.splice(at + step, 0, column);
    set({ columns: next });
  }
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="record-label text-md">{t("inventoryTemplates.settings.columns")}</legend>
        <ul className="space-y-2">
          {columns.map(({ field, text }, at) => {
            const name = columnName(t, field);
            return (
              <li key={field} className="space-y-1 border-b border-border pb-2">
                <div className="flex items-center">
                  <Checkbox
                    label={name}
                    aria-label={t("inventoryTemplates.settings.showColumn", { name })}
                    isSelected
                    isDisabled={field === PRODUCT_NAME_COLUMN}
                    onChange={() =>
                      set({ columns: columns.filter((column) => column.field !== field) })
                    }
                  />
                  <span className="ml-auto flex">
                    {(
                      [
                        [ArrowUp, "moveColumnUp", at === 0, -1],
                        [ArrowDown, "moveColumnDown", at === columns.length - 1, 1],
                      ] as const
                    ).map(([Icon, label, isDisabled, step]) => (
                      <Button
                        key={label}
                        variant="ghost"
                        size="compact"
                        className="p-1"
                        aria-label={t(`inventoryTemplates.settings.${label}`, { name })}
                        isDisabled={isDisabled}
                        onPress={() => move(at, step)}
                      >
                        <Icon className="size-4" aria-hidden />
                      </Button>
                    ))}
                  </span>
                </div>
                <TextField
                  label={t("inventoryTemplates.settings.columnTitle", { name })}
                  hideLabel
                  placeholder={t(COLUMN_TITLES[field])}
                  maxLength={200}
                  value={text}
                  onChange={(value) =>
                    set({
                      columns: columns.map((column) =>
                        column.field === field ? { ...column, text: value } : column,
                      ),
                    })
                  }
                />
              </li>
            );
          })}
        </ul>
        {missing.map((field) => {
          const name = columnName(t, field);
          return (
            <Checkbox
              key={field}
              label={name}
              aria-label={t("inventoryTemplates.settings.showColumn", { name })}
              isSelected={false}
              onChange={() => set({ columns: [...columns, { field, text: "" }] })}
            />
          );
        })}
        <p className="text-sm text-text-muted">{t("inventoryTemplates.settings.nameRequired")}</p>
      </fieldset>
      <Checkbox
        label={t("inventoryTemplates.settings.descriptions")}
        isSelected={block.descriptions}
        onChange={(descriptions) => set({ descriptions })}
      />
      <Checkbox
        label={t("inventoryTemplates.settings.boldProductName")}
        isSelected={block.boldProductName ?? false}
        onChange={(boldProductName) => set({ boldProductName })}
      />
      <Checkbox
        label={t("inventoryTemplates.settings.stripes")}
        isSelected={block.stripes}
        onChange={(stripes) => set({ stripes })}
      />
      <Choice
        label={t("inventoryTemplates.settings.borders")}
        options={(["lines", "grid", "none"] as const).map((id) => ({
          id,
          name: t(`inventoryTemplates.settings.lines.${id}`),
        }))}
        value={block.borders}
        onChange={(borders) => set({ borders })}
      />
      <ColorField
        label={t("inventoryTemplates.settings.headBackground")}
        value={block.headBackground}
        onChange={(headBackground) => set({ headBackground })}
        canClear
      />
      <ColorField
        label={t("inventoryTemplates.settings.headColor")}
        value={block.headColor}
        onChange={(headColor) => set({ headColor })}
        canClear
      />
    </>
  );
}
