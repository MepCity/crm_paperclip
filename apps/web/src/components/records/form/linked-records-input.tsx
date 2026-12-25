"use client";

import { type FieldDefinition, type FieldValue, linkedRefs } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import { useState } from "react";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { SelectRecordDialog } from "./record-picker";
import type { SelectRecordDialogProps } from "./select-record-dialog";

export interface LinkedRecordsInputProps {
  id: string;
  field: FieldDefinition;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  hideLabel?: boolean;
  disabled?: boolean;
  errorMessage?: string;
  recordService?: SelectRecordDialogProps["recordService"];
  ownerNames?: Readonly<Record<string, string>>;
}

/** The records of a multi-select lookup: each can be taken out, and the picker adds more. */
export function LinkedRecordsInput({
  id,
  field,
  value,
  onChange,
  hideLabel,
  disabled,
  errorMessage,
  recordService,
  ownerNames,
}: LinkedRecordsInputProps) {
  const t = useUiTranslations();
  const [adding, setAdding] = useState(false);
  const refs = linkedRefs(value);
  const errorId = `${id}-error`;
  const change = (next: ReturnType<typeof linkedRefs>) => onChange(next.length ? [...next] : null);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {hideLabel ? null : (
        <span aria-hidden className="record-label text-md">
          {field.label}
        </span>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame */}
      <div
        id={id}
        role="group"
        aria-label={field.label}
        aria-describedby={errorMessage ? errorId : undefined}
        className={`flex min-h-8 flex-wrap items-center gap-1 rounded-md border bg-surface px-2 py-1 text-md ${
          errorMessage ? "border-error" : "border-border"
        }`}
      >
        {refs.map((ref) => {
          const name = isRestrictedId(ref.id)
            ? t("recordUi.form.noAccess")
            : ref.name?.trim() || ref.id;
          return (
            <span
              key={ref.id}
              data-linked-record={ref.id}
              className="inline-flex max-w-full items-center gap-1 rounded bg-surface-muted px-1.5 text-text"
            >
              <span className="truncate">{name}</span>
              {disabled ? null : (
                <button
                  type="button"
                  aria-label={t("recordUi.form.removeLink", { name })}
                  onClick={() => change(refs.filter((other) => other !== ref))}
                >
                  <Icons.close aria-hidden className="h-3 w-3" />
                </button>
              )}
            </span>
          );
        })}
        <button
          type="button"
          className="ml-auto shrink-0"
          aria-label={t("recordUi.form.addLinks", { label: field.label })}
          disabled={disabled}
          onClick={() => setAdding(true)}
        >
          <Icons.recordLookup
            module={field.lookup?.module ?? ""}
            className="record-input-end-icon"
            aria-hidden
          />
        </button>
      </div>
      {errorMessage ? (
        <p id={errorId} className="record-form-validation-error">
          {errorMessage}
        </p>
      ) : null}
      {adding && field.lookup ? (
        <SelectRecordDialog
          module={field.lookup.module}
          selection="multiple"
          excludedIds={refs.map((ref) => ref.id)}
          title={t("recordUi.form.addLinks", { label: field.label })}
          doneLabel={t("records.links.addConfirm")}
          recordService={recordService}
          ownerNames={ownerNames}
          onDone={(added) => {
            change([...refs, ...added.filter((ref) => !refs.some(({ id }) => id === ref.id))]);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : null}
    </div>
  );
}
