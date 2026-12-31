"use client";

import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleSuffixLabel, useRecordLabel } from "@/i18n/record-labels";
import { useModulePermission } from "@/lib/access";
import { isFieldValueEmpty } from "../field-format";
import { isLiftable, MaskToggle, useRecordMasks } from "../masked-values";
import { FieldPencil } from "./field-pencil";
import { FieldValueView } from "./field-value";
import { useInlineEdit } from "./inline-edit-context";
import { InlineFieldEditor } from "./inline-field-editor";
import { useRecordCall } from "./record-call-context";

/** The value is made of links, so only the pencil opens the editor. */
const LINK_TYPES: ReadonlySet<string> = new Set([
  "website",
  "email",
  "multiselectlookup",
  "imageupload",
  "fileupload",
]);

export interface DetailFieldRowProps {
  field: FieldDefinition;
  value: FieldValue;
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
  auditTimestamp?: string | null;
  layout: "business" | "details" | "details-full" | "details-full-description";
  callAction?: boolean;
  /** Plain text after the value, e.g. " - Contacts" after a relation link. */
  suffix?: string;
  valueSuffix?: string;
  onEdit?: (apiName: string) => void;
  /** Places the label and the value itself, as a page design does; `layout` is not used then. */
  frame?: (pieces: DetailFieldPieces) => ReactNode;
}

export interface DetailFieldPieces {
  label: string;
  value: ReactNode;
  /** What stands behind the value: its suffix, the call button and the pencil. */
  extras: ReactNode;
  editing: boolean;
  empty: boolean;
}

/** Shows the tooltip of the field to the mouse and to the keyboard. */
function DetailFieldHint({ text, label }: { text: string; label: string }) {
  const t = useUiTranslations();
  return (
    <TooltipTrigger>
      <Button
        variant="ghost"
        className="detail-field-hint"
        aria-label={`${label}: ${t("records.form.help")}`}
      >
        <Icons.recordInfoFilled aria-hidden className="size-3" />
      </Button>
      <Tooltip className="detail-field-tooltip">{text}</Tooltip>
    </TooltipTrigger>
  );
}

export function DetailFieldRow({
  field,
  value: stored,
  ownerNames,
  format,
  auditTimestamp,
  layout,
  callAction,
  suffix,
  valueSuffix,
  onEdit,
  frame,
}: DetailFieldRowProps) {
  const t = useUiTranslations();
  const recordLabel = useRecordLabel();
  const adapter = useMetadataDisplayAdapter();
  const inline = useInlineEdit();
  const openCall = useRecordCall();
  const mayLogCall = useModulePermission("Calls", "create");
  const masks = useRecordMasks();
  const value = (isLiftable(field, stored) ? masks?.value(field.apiName) : undefined) ?? stored;
  const rowId = useId();
  const editable = inline?.eligible(field) ?? false;
  const editing = editable && inline?.activeId === rowId;
  const valueWrapRef = useRef<HTMLDivElement>(null);
  const valueButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      (
        valueButton.current ??
        valueWrapRef.current?.querySelector<HTMLButtonElement>(".detail-field-edit")
      )?.focus({ preventScroll: true });
    }
  }, [editing]);
  function close() {
    restoreFocus.current = true;
    inline?.activate(null);
  }
  const edit = editable
    ? () => inline?.activate(rowId)
    : onEdit
      ? () => onEdit(field.apiName)
      : undefined;
  const rowClass =
    layout === "business"
      ? "detail-business-row"
      : layout === "details-full-description"
        ? "detail-details-row-full detail-details-row-description"
        : layout === "details-full"
          ? "detail-details-row-full"
          : "detail-details-row";

  const [wrappedValue, setWrappedValue] = useState(false);
  const [wrappedLink, setWrappedLink] = useState(false);

  useLayoutEffect(() => {
    if (frame || layout === "business" || editing) {
      setWrappedValue(false);
      setWrappedLink(false);
      return;
    }
    const wrap = valueWrapRef.current;
    if (!wrap) {
      setWrappedValue(false);
      return;
    }

    const measure = () => {
      const valueEl = wrap.querySelector(".detail-field-value, .detail-field-value-link");
      if (!valueEl) {
        setWrappedValue(false);
        setWrappedLink(false);
        return;
      }
      const lineHeight = Number.parseFloat(getComputedStyle(valueEl).lineHeight);
      const isAuditValue = valueEl.querySelector(".detail-audit-timestamp") !== null;
      const isLink = valueEl.classList.contains("detail-field-value-link");
      const wraps = !isAuditValue && valueEl.scrollHeight > lineHeight + 1;
      setWrappedValue(wraps);
      setWrappedLink(wraps && isLink);
    };

    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [frame, layout, editing]);

  const label = adapter.getNamedLabel(field.label, field.custom);
  const phone = field.dataType === "phone";
  const businessPhone = layout === "business" && phone;
  const showHandset =
    (callAction || businessPhone || (phone && !frame)) && !isFieldValueEmpty(field, value);
  const canCall = (callAction || businessPhone) && mayLogCall;
  const handsetClass = `ms-1.5 inline-flex shrink-0 items-center justify-center self-center ${phone ? "detail-business-handset" : "size-4 text-text-muted hover:text-text"}`;
  const handset = (
    <Icons.phone aria-hidden className={phone ? "size-(--size-detail-handset-icon)" : "size-3.5"} />
  );
  const shown =
    editing && inline ? (
      <InlineFieldEditor
        key={rowId}
        field={field}
        value={value}
        seenValue={stored}
        users={inline.users}
        lookupOwnerNames={inline.ownerNames ?? ownerNames}
        onSave={inline.save}
        onCancel={close}
        onComplete={close}
      />
    ) : editable && !LINK_TYPES.has(field.dataType) ? (
      <button
        ref={valueButton}
        type="button"
        className="detail-inline-value-button"
        aria-label={t("recordUi.detail.editValue", { label })}
        onClick={edit}
      >
        <FieldValueView
          field={field}
          value={value}
          ownerNames={ownerNames}
          format={format}
          auditTimestamp={auditTimestamp}
        />
      </button>
    ) : (
      <FieldValueView
        field={field}
        value={value}
        ownerNames={ownerNames}
        format={format}
        auditTimestamp={auditTimestamp}
      />
    );
  const extras = editing ? null : (
    <>
      <MaskToggle field={field} value={stored} />
      {(suffix ?? valueSuffix) && !isFieldValueEmpty(field, value) ? (
        <span className="detail-field-value" data-field-suffix style={{ whiteSpace: "pre-wrap" }}>
          {` ${moduleSuffixLabel((suffix ?? valueSuffix ?? "").trimStart(), recordLabel)}`}
        </span>
      ) : null}
      {showHandset && canCall ? (
        <Button
          variant="icon"
          size="compact"
          aria-label={t("recordUi.common.call")}
          onPress={openCall ?? undefined}
          laterModule={openCall ? undefined : "M5"}
          className={handsetClass}
        >
          {handset}
        </Button>
      ) : showHandset && phone ? (
        <span className={handsetClass} aria-hidden="true">
          {handset}
        </span>
      ) : null}
      {edit ? (
        <FieldPencil label={t("recordUi.detail.editField", { label })} onClick={edit} />
      ) : null}
    </>
  );
  if (frame)
    return frame({
      label,
      value: shown,
      extras,
      editing,
      empty: isFieldValueEmpty(field, value),
    });

  const hint = field.tooltip ? <DetailFieldHint text={field.tooltip} label={label} /> : null;
  return (
    <div
      className={rowClass}
      data-detail-field={field.apiName}
      data-detail-wrapped={wrappedValue ? "true" : undefined}
      data-detail-wrapped-link={wrappedLink ? "true" : undefined}
    >
      <div className="detail-field-label">
        {label}
        {layout === "business" ? null : hint}
      </div>
      {layout === "business" ? hint : null}
      <div
        className="detail-field-value-wrap"
        data-editable-value={edit && !editing ? "" : undefined}
        ref={valueWrapRef}
      >
        {shown}
        {extras}
      </div>
    </div>
  );
}
