"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { ErrorText } from "@/modules/documents/document-dialogs";
import {
  type Align,
  type Block,
  blockLink,
  type ColumnsBlock,
  PAGE_WIDTH,
  setColumnCount,
} from "./blocks";
import { useImageUpload } from "./image-dialog";
import type { EmailTemplatesPort } from "./port";

const SPACINGS = [
  { id: "0", key: "none" },
  { id: "8px 24px", key: "small" },
  { id: "12px 24px", key: "medium" },
  { id: "24px", key: "large" },
] as const;

/** Asks for a merge field and hands over its token. */
export type AskField = (insert: (token: string) => void) => void;

/** What can be set on the chosen block; the words of a text block are written in place. */
export function BlockSettings({
  port,
  block,
  onChange,
  onAskField,
}: {
  port: EmailTemplatesPort;
  block: Block;
  onChange: (change: (block: Block) => Block) => void;
  onAskField: AskField;
}) {
  const t = useUiTranslations();
  /** Changes the block as it is by then: an upload or a dialog may have taken a while. */
  const set = (values: Partial<Record<string, unknown>>) =>
    onChange((current) => ({ ...current, ...values }) as Block);
  const upload = useImageUpload(port, (imageId, file, width) =>
    onChange((current) =>
      current.type === "image"
        ? {
            ...current,
            imageId,
            alt: current.alt || file.name.replace(/\.\w+$/, ""),
            // A small logo is not blown up.
            width: Math.max(10, Math.min(current.width, width ?? current.width)),
          }
        : current,
    ),
  );
  const link = (href: string) => (
    <div className="space-y-1">
      <TextField
        label={t("modules.templates.blocks.linkTo")}
        placeholder={t("modules.templates.blocks.linkExample")}
        maxLength={2000}
        value={href}
        isInvalid={blockLink(href) === null}
        errorMessage={t("modules.templates.blocks.invalidLink")}
        onChange={(value) => set({ href: value })}
      />
      <Button variant="ghost" size="sm" onPress={() => onAskField((token) => set({ href: token }))}>
        {t("modules.templates.blocks.linkField")}
      </Button>
    </div>
  );
  const spacings = SPACINGS.some(({ id }) => id === block.padding)
    ? SPACINGS
    : [...SPACINGS, { id: block.padding, key: "asWritten" } as const];
  return (
    <section
      aria-label={t("modules.templates.blocks.settings")}
      className="space-y-4 border border-border bg-surface p-4"
    >
      <h3 className="font-semibold">{t(`modules.templates.blocks.${block.type}`)}</h3>
      {block.type === "image" ? (
        <>
          {upload.button}
          <ErrorText error={upload.error} />
          <TextField
            label={t("modules.templates.imageAlt")}
            description={t("modules.templates.imageAltHint")}
            maxLength={300}
            value={block.alt}
            onChange={(alt) => set({ alt })}
          />
          <NumberField
            label={t("modules.templates.imageWidth")}
            minValue={10}
            maxValue={PAGE_WIDTH}
            value={block.width}
            onChange={(width) => set({ width: width || PAGE_WIDTH })}
          />
          {link(block.href)}
        </>
      ) : null}
      {block.type === "button" ? (
        <>
          <TextField
            label={t("modules.templates.blocks.buttonLabel")}
            maxLength={200}
            value={block.label}
            onChange={(label) => set({ label })}
          />
          {link(block.href)}
          <ColorField
            label={t("modules.templates.blocks.buttonColor")}
            value={block.color}
            onChange={(color) => set({ color })}
          />
          <ColorField
            label={t("modules.templates.blocks.buttonTextColor")}
            value={block.textColor}
            onChange={(textColor) => set({ textColor })}
          />
        </>
      ) : null}
      {block.type === "divider" ? (
        <ColorField
          label={t("modules.templates.blocks.lineColor")}
          value={block.color}
          onChange={(color) => set({ color })}
        />
      ) : null}
      {block.type === "spacer" ? (
        <NumberField
          label={t("modules.templates.blocks.height")}
          minValue={4}
          maxValue={200}
          value={block.height}
          onChange={(height) => set({ height: height || 4 })}
        />
      ) : null}
      {block.type === "columns" ? (
        <Choice
          label={t("modules.templates.blocks.columnCount")}
          options={[2, 3].map((count) => ({ id: String(count), name: String(count) }))}
          value={String(block.columns.length)}
          onChange={(count) =>
            onChange((current) => setColumnCount(current as ColumnsBlock, Number(count)))
          }
        />
      ) : null}
      {block.type === "image" || block.type === "button" || block.type === "text" ? (
        <Choice
          label={t("modules.templates.blocks.align")}
          options={(["left", "center", "right"] as const).map((id) => ({
            id,
            name: t(`modules.templates.blocks.${id}`),
          }))}
          value={block.align}
          onChange={(align) => set({ align: align as Align })}
        />
      ) : null}
      {block.type === "spacer" || block.type === "columns" ? null : (
        <Choice
          label={t("modules.templates.blocks.spacing")}
          options={spacings.map(({ id, key }) => ({
            id,
            name: t(`modules.templates.blocks.spacings.${key}`),
          }))}
          value={block.padding}
          onChange={(padding) => set({ padding })}
        />
      )}
      <ColorField
        label={t("modules.templates.blocks.background")}
        value={block.background}
        onChange={(background) => set({ background })}
        canClear
      />
    </section>
  );
}

export function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Select
      label={label}
      items={options}
      value={value}
      onChange={(key) => key !== null && onChange(String(key))}
    >
      {(item) => (
        <SelectItem id={item.id} textValue={item.name}>
          {item.name}
        </SelectItem>
      )}
    </Select>
  );
}

export function ColorField({
  label,
  value,
  onChange,
  canClear = false,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
  canClear?: boolean;
}) {
  const t = useUiTranslations();
  const id = useId();
  return (
    <div className="flex items-center gap-3">
      <label htmlFor={id} className="record-label flex-1 text-md">
        {label}
      </label>
      {canClear && value ? (
        <Button variant="ghost" size="sm" onPress={() => onChange("")}>
          {t("recordUi.notes.noColor")}
        </Button>
      ) : null}
      <input
        id={id}
        type="color"
        value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff"}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-12 border border-control-border bg-surface"
      />
    </div>
  );
}
