"use client";

import { isAppError, ValidationError } from "@crm/core/errors";
import type {
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  ModuleMetadata,
  RecordData,
  RecordId,
} from "@crm/core/records";
import { offeredField } from "@crm/core/records/field-dependencies";
import { compareText } from "@crm/core/text";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FieldInput, type OwnerOption } from "@/components/records/form/field-input";
import {
  focusInvalidField,
  invalidControlSelector,
} from "@/components/records/form/focus-invalid-field";
import { normalizeFormValue } from "@/components/records/form/form-model";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { Button } from "@/components/ui/button";
import { claimOpeningFocus } from "@/components/ui/opening-focus";
import { RecordChoice } from "@/components/ui/record-choice";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMassUpdate } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { activeCurrencies } from "@/lib/records/record-format";
import { fieldConflict, fieldConflictSummary } from "../form/form-save-error";
import "@/components/parts.css";

export interface MassUpdateDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  module: ModuleApiName;
  recordIds: readonly RecordId[];
  fields: readonly FieldDefinition[];
  /** The chosen records as the list shows them; a dependent field offers what fits all of them. */
  records?: readonly Pick<RecordData, "fields">[];
  dependencies?: ModuleMetadata["fieldDependencies"] | undefined;
  users?: readonly OwnerOption[];
  onSuccess: () => void;
}

export function MassUpdateDialog({
  isOpen,
  onOpenChange,
  module,
  recordIds,
  fields,
  records = [],
  dependencies,
  users = [],
  onSuccess,
}: MassUpdateDialogProps) {
  const t = useUiTranslations();
  const format = useFormat();
  const validationTexts = useValidationTexts();
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const valueCell = useRef<HTMLDivElement>(null);
  const focusConflict = useRef(false);
  const [selectedApiName, setSelectedApiName] = useState<string | null>(null);
  const [value, setValue] = useState<FieldValue | undefined>(undefined);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const massUpdate = useMassUpdate(module);

  const selectedField = useMemo(() => {
    const field = fields.find((item) => item.apiName === selectedApiName);
    const parent = dependencies?.find(({ child }) => child === selectedApiName)?.parent;
    if (!field || !parent) return field ?? null;
    return records
      .filter((record) => Object.hasOwn(record.fields, parent))
      .reduce((offered, record) => offeredField(dependencies, offered, record.fields), field);
  }, [fields, selectedApiName, records, dependencies]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedApiName(null);
    setValue(undefined);
    setFieldError(null);
    setGeneralError(null);
    const frame = requestAnimationFrame(() => claimOpeningFocus(cancelRef.current));
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  function close() {
    if (massUpdate.isPending) return;
    onOpenChange(false);
  }

  function onFieldChange(apiName: string | null) {
    setSelectedApiName(apiName);
    setValue(undefined);
    setFieldError(null);
    setGeneralError(null);
  }

  const fieldOptions = useMemo(
    () =>
      fields
        .map((field) => ({ value: field.apiName, label: field.label }))
        .sort((a, b) => compareText(a.label, b.label)),
    [fields],
  );

  const busy = massUpdate.isPending;
  const updateEnabled = Boolean(selectedField) && !busy;

  useEffect(() => {
    if (busy || !fieldError || !focusConflict.current) return;
    focusConflict.current = false;
    const control = valueCell.current?.querySelector<HTMLElement>(invalidControlSelector);
    if (control) focusInvalidField(control);
  }, [busy, fieldError]);

  async function submit() {
    if (!selectedField || busy) return;
    setGeneralError(null);
    const invalid = validateRecordForm(
      [selectedField],
      { [selectedField.apiName]: value },
      (field) => field.label,
      validationTexts,
    )[selectedField.apiName];
    if (invalid) {
      setFieldError(invalid);
      return;
    }
    setFieldError(null);
    const resolvedValue =
      selectedField.dataType === "boolean"
        ? value === true
        : normalizeFormValue(selectedField, value);
    const payload = {
      [selectedField.apiName]: resolvedValue,
    };
    try {
      await massUpdate.mutateAsync({ ids: recordIds, input: payload });
      onOpenChange(false);
      toast({ variant: "success", title: t("records.list.massUpdated") });
      onSuccess();
    } catch (error) {
      const duplicate = fieldConflict(error);
      if (duplicate) {
        const label = fields.find((field) => field.apiName === duplicate.field)?.label;
        setGeneralError(
          fieldConflictSummary(duplicate, label, t("serverErrors.messages.uniqueValue")) ??
            duplicate.message,
        );
        if (duplicate.field === selectedField.apiName) {
          focusConflict.current = true;
          setFieldError(duplicate.message);
        }
        return;
      }
      if (error instanceof ValidationError) {
        const fieldMessages = error.fieldErrors[selectedField.apiName];
        if (fieldMessages?.length) {
          setFieldError(fieldMessages.join(" "));
          return;
        }
        const dataMessages = error.fieldErrors.data;
        if (dataMessages?.length) {
          setGeneralError(dataMessages.join(" "));
          return;
        }
        const first = Object.values(error.fieldErrors).flat()[0];
        setGeneralError(first ?? error.message);
        return;
      }
      setGeneralError(
        isAppError(error)
          ? error.message
          : error instanceof Error
            ? error.message
            : t("recordUi.common.updateFailed"),
      );
    }
  }

  const panelClassName = [
    "mass-update-modal-panel",
    fieldError || generalError ? "mass-update-modal-panel--grow" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <TopAlignedModal
      isOpen={isOpen}
      isDismissable={!busy}
      aria-labelledby={titleId}
      panelClassName={panelClassName}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <div data-mass-update-dialog>
        <h2 id={titleId} className="mass-update-title">
          {t("records.actions.massUpdate")}
        </h2>
        <div className="mass-update-field-row">
          <div className="mass-update-field-selector">
            <RecordChoice
              id="mass-update-field"
              label={t("records.form.field") || "Field"}
              hideLabel
              value={selectedApiName}
              onChange={(next) => onFieldChange(next)}
              options={[
                { value: null, label: t("records.list.selectAField") },
                ...fieldOptions.map((option) => ({
                  value: option.value,
                  label: option.label,
                })),
              ]}
              mutedEmpty
              searchable
              searchLabel={t("records.chrome.search")}
            />
          </div>
          <div className="mass-update-value-cell" ref={valueCell}>
            {selectedField ? (
              <FieldInput
                field={activeCurrencies(selectedField, format)}
                value={value ?? null}
                onChange={setValue}
                errorMessage={fieldError ?? undefined}
                hideLabel
                disabled={busy}
                users={users}
                options={selectedField.picklist}
                searchable={selectedField.dataType === "picklist"}
              />
            ) : (
              <div
                className="mass-update-value-placeholder"
                aria-hidden="true"
                data-part="value-placeholder"
              />
            )}
          </div>
        </div>
        {generalError ? (
          <p className="mass-update-general-error" role="alert">
            {generalError}
          </p>
        ) : null}
        <div className="mass-update-actions">
          <Button
            ref={cancelRef}
            variant="secondary"
            size="record"
            className="mass-update-cancel"
            isDisabled={busy}
            onPress={close}
          >
            {t("common.actions.cancel")}
          </Button>
          <Button
            variant="primary"
            size="record"
            className="mass-update-update"
            isDisabled={!updateEnabled}
            isPending={busy}
            onPress={() => void submit()}
          >
            {t("records.list.update")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
