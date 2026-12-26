"use client";

import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { EditorSave } from "@/components/records/conflict/use-record-conflict";
import { FieldInput } from "@/components/records/form/field-input";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { Button } from "@/components/ui/button";
import { claimOpeningFocus } from "@/components/ui/opening-focus";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import {
  type StageBarStage,
  type StageChangeFieldErrors,
  type StageChangeFormValues,
  StageChangeSubmitError,
} from "./types";
import "@/components/parts.css";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

export interface StageChangeDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  stages: readonly StageBarStage[];
  initialValues: StageChangeFormValues;
  reasonForLossOptions: readonly { storedValue: string; displayValue: string }[];
  showReasonForLoss: boolean;
  onSubmit: (values: StageChangeFormValues) => EditorSave;
  isPending?: boolean;
  currencyPrefix?: string;
}

function field(
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
  extra: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    apiName,
    label,
    dataType,
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
    views: { view: true, create: true, edit: true, quickCreate: false },
    ...extra,
  };
}

const amountField = field("Amount", "Amount", "currency");
const closingDateField = field("Closing_Date", "Closing Date", "date");
const stageField = field("Stage", "Stage", "picklist");
const reasonField = field("Reason_For_Loss", "Reason for Loss", "picklist");

export function StageChangeDialog({
  isOpen,
  onOpenChange,
  stages,
  initialValues,
  reasonForLossOptions,
  showReasonForLoss,
  onSubmit,
  isPending = false,
  currencyPrefix = "$",
}: StageChangeDialogProps) {
  const t = useUiTranslations();
  const validationTexts = useValidationTexts();
  const adapter = useMetadataDisplayAdapter();
  const shown = {
    amount: adapter.adaptField("Deals", amountField),
    closingDate: adapter.adaptField("Deals", closingDateField),
    stage: adapter.adaptField("Deals", stageField),
    reason: adapter.adaptField("Deals", reasonField),
  };
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [values, setValues] = useState(initialValues);
  const [fieldErrors, setFieldErrors] = useState<StageChangeFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const stagePicklist = useMemo(
    () =>
      stages.map((stage) => ({
        storedValue: stage.value,
        displayValue: stage.label,
      })),
    [stages],
  );

  useEffect(() => {
    if (!isOpen) return;
    setValues(initialValues);
    setFieldErrors({});
    setSubmitError(null);
    const frame = requestAnimationFrame(() => claimOpeningFocus(cancelRef.current));
    return () => cancelAnimationFrame(frame);
  }, [isOpen, initialValues]);

  const reasonVisible =
    showReasonForLoss || stages.find((s) => s.value === values.stage)?.kind === "lost";
  const busy = isPending || submitting;

  function close() {
    if (busy) return;
    onOpenChange(false);
  }

  function patch(fieldName: keyof StageChangeFormValues, next: FieldValue) {
    setValues((current) => ({
      ...current,
      [fieldName]:
        fieldName === "amount"
          ? typeof next === "number" || typeof next === "string"
            ? next
            : null
          : fieldName === "reasonForLoss"
            ? typeof next === "string"
              ? next
              : null
            : typeof next === "string"
              ? next
              : "",
    }));
    setFieldErrors((current) => {
      const { [fieldName]: _removed, ...rest } = current;
      return rest;
    });
  }

  async function submit() {
    if (busy) return;
    const nextErrors: StageChangeFieldErrors = {};
    if (!values.stage)
      nextErrors.stage = t("records.form.fieldRequired", { field: shown.stage.label });
    if (!values.closingDate?.trim()) {
      nextErrors.closingDate = t("records.form.fieldRequired", { field: shown.closingDate.label });
    }
    const invalid = validateRecordForm(
      [shown.amount, shown.closingDate],
      { Amount: values.amount, Closing_Date: values.closingDate },
      (field) => field.label,
      validationTexts,
    );
    if (invalid.Amount) nextErrors.amount = invalid.Amount;
    if (invalid.Closing_Date) nextErrors.closingDate ??= invalid.Closing_Date;
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      if ((await onSubmit(values)) !== false) onOpenChange(false);
    } catch (error) {
      if (error instanceof StageChangeSubmitError) {
        const shown: StageChangeFieldErrors = {};
        const hidden: string[] = [];
        for (const [key, message] of Object.entries(error.fieldErrors)) {
          if (!message) continue;
          if (key === "reasonForLoss" && !reasonVisible) hidden.push(message);
          else shown[key as keyof StageChangeFieldErrors] = message;
        }
        setFieldErrors(shown);
        const messages = [error.generalMessage, ...hidden].filter(Boolean) as string[];
        if (messages.length) setSubmitError(messages.join(" "));
        else if (!Object.keys(shown).length) setSubmitError(t("recordUi.common.updateFailed"));
        return;
      }
      setSubmitError(
        error instanceof Error && error.message ? error.message : t("recordUi.common.updateFailed"),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <TopAlignedModal
      isOpen={isOpen}
      isDismissable={!busy}
      aria-labelledby={titleId}
      panelClassName="stage-change-modal-panel"
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <div data-stage-change-dialog>
        <h2 id={titleId} className="stage-change-title">
          {t("recordUi.detail.verifyDetails")}
        </h2>
        <div className="stage-change-fields">
          <FieldInput
            field={shown.amount}
            value={values.amount}
            onChange={(next) => patch("amount", next)}
            errorMessage={fieldErrors.amount}
            disabled={busy}
            currencyPrefix={currencyPrefix}
          />
          <FieldInput
            field={shown.closingDate}
            value={values.closingDate}
            onChange={(next) => patch("closingDate", typeof next === "string" ? next : "")}
            errorMessage={fieldErrors.closingDate}
            disabled={busy}
          />
          <FieldInput
            field={shown.stage}
            value={values.stage}
            onChange={(next) => patch("stage", next)}
            errorMessage={fieldErrors.stage}
            disabled={busy}
            options={stagePicklist}
            searchable
          />
          {reasonVisible ? (
            <FieldInput
              field={shown.reason}
              value={values.reasonForLoss}
              onChange={(next) => patch("reasonForLoss", next)}
              errorMessage={fieldErrors.reasonForLoss}
              disabled={busy}
              options={reasonForLossOptions}
              searchable
            />
          ) : null}
        </div>
        {submitError ? (
          <p className="stage-change-error text-sm text-danger" role="alert">
            {submitError}
          </p>
        ) : null}
        <div className="stage-change-actions">
          <Button
            ref={cancelRef}
            variant="secondary"
            size="record"
            className="stage-change-action-button"
            isDisabled={busy}
            onPress={close}
          >
            {t("common.actions.cancel")}
          </Button>
          <Button
            variant="primary"
            size="record"
            className="stage-change-action-button"
            isDisabled={busy}
            isPending={busy}
            onPress={() => void submit()}
          >
            {t("common.actions.save")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
