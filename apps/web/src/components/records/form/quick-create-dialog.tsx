"use client";

import type {
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  ModuleMetadata,
  RecordData,
} from "@crm/core/records";
import { useEffect, useId, useRef, useState } from "react";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useCreateRecord, useUsers } from "@/lib/api/client/hooks";
import { useUnsavedWork } from "@/lib/api/client/unsaved-work";
import { useFormat } from "@/lib/format-context";
import { useCurrentUserId } from "@/lib/preferences";
import { useDependentFields } from "@/lib/records/dependent-fields";
import { activeCurrencies } from "@/lib/records/record-format";
import { recordLayoutState, ruleMessages } from "@/lib/records/record-rules";
import { RecordFilesProvider } from "../files/record-files-context";
import { FieldInput } from "./field-input";
import { focusInvalidField, invalidControlSelector } from "./focus-invalid-field";
import {
  defaultFormValues,
  formPayload,
  initialFormValues,
  normalizeFormValue,
} from "./form-model";
import {
  fieldConflict,
  fieldConflictSummary,
  formSaveBannerMessage,
  formSaveFieldErrors,
} from "./form-save-error";
import { validateRecordForm } from "./form-validation";
import { OwnerThresholdNotice } from "./owner-threshold-notice";

/** The layout's quick-create fields plus whatever else a save would be refused without. */
export function quickCreateFields(metadata: ModuleMetadata): FieldDefinition[] {
  return metadata.fields.filter(
    (field) =>
      !field.readOnly &&
      // Rows are written in the full form.
      !(field.subform && !field.required) &&
      // The new record belongs to the person who makes it; other people are fields like any other.
      (field.dataType !== "ownerlookup" || field.custom) &&
      (field.views.quickCreate || (field.required && field.views.create)),
  );
}

/** Records that need line items cannot be made from a few fields. */
export function canQuickCreate(metadata: ModuleMetadata): boolean {
  const fields = quickCreateFields(metadata);
  return (
    fields.length > 0 && fields.every((field) => field.dataType !== "subform" && !field.addressPart)
  );
}

function startValues(
  metadata: ModuleMetadata,
  nameField: string,
  typed: string,
): Record<string, FieldValue> {
  const text = typed.trim();
  if (!text) return {};
  if (nameField !== "Full_Name") return { [nameField]: text };
  const parts = text.split(/\s+/);
  const last = parts.pop() ?? "";
  const hasFirst = metadata.fields.some((field) => field.apiName === "First_Name");
  return hasFirst && parts.length
    ? { First_Name: parts.join(" "), Last_Name: last }
    : { Last_Name: text };
}

/** Creates a record from inside a record picker, so the form that opened it stays as it is. */
export function QuickCreateDialog({
  module,
  metadata: rawMetadata,
  nameField,
  initialName,
  onCreated,
  onCancel,
}: {
  module: ModuleApiName;
  metadata: ModuleMetadata;
  nameField: string;
  initialName: string;
  onCreated: (record: RecordData) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const validationTexts = useValidationTexts();
  const metadata = useMetadataDisplayAdapter().adaptModule(rawMetadata);
  const offered = quickCreateFields(metadata);
  const format = useFormat();
  const { timeZone } = format;
  const users = useUsers();
  const userId = useCurrentUserId() ?? "";
  const create = useCreateRecord(module);
  const titleId = useId();
  const dependent = useDependentFields(metadata);
  const saving = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const focusErrors = useRef(false);
  const [values, setValues] = useState<Record<string, FieldValue>>(() =>
    initialFormValues(offered, {
      ...defaultFormValues(offered, timeZone),
      ...startValues(metadata, nameField, initialName),
    }),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  useUnsavedWork(true);

  useEffect(() => {
    if (!focusErrors.current || Object.keys(errors).length === 0) return;
    focusErrors.current = false;
    const control = formRef.current?.querySelector<HTMLElement>(invalidControlSelector);
    if (control) focusInvalidField(control);
  }, [errors]);

  const entered = Object.fromEntries(
    metadata.fields.flatMap((field) =>
      field.apiName in values
        ? [[field.apiName, normalizeFormValue(field, values[field.apiName])]]
        : [],
    ),
  );
  const ruled = recordLayoutState(metadata, entered, { userId, timeZone });
  // A layout rule can ask for a field that this window does not offer on its own.
  const fields = metadata.fields
    .filter(
      (field) =>
        (offered.includes(field) || ruled.required.has(field.apiName)) &&
        !ruled.hidden.has(field.apiName),
    )
    .map((field) => (ruled.required.has(field.apiName) ? { ...field, required: true } : field));

  const save = async () => {
    if (saving.current) return;
    const invalid = validateRecordForm(fields, values, (field) => field.label, validationTexts);
    const broken = ruleMessages(
      metadata,
      new Set(fields.map((field) => field.apiName)),
      entered,
      undefined,
      { userId, timeZone },
    );
    for (const [name, message] of Object.entries(broken)) invalid[name] ??= message;
    const hasErrors = Object.keys(invalid).length > 0;
    focusErrors.current = hasErrors;
    setErrors(invalid);
    setBanner(null);
    if (hasErrors) return;
    saving.current = true;
    try {
      onCreated(await create.mutateAsync(formPayload(fields, values)));
    } catch (error) {
      const byField = formSaveFieldErrors(error) ?? {};
      focusErrors.current = Object.keys(byField).length > 0;
      setErrors(byField);
      const hidden = Object.entries(byField)
        .filter(([name]) => !fields.some((field) => field.apiName === name))
        .map(([, message]) => message);
      const duplicate = fieldConflict(error);
      const duplicateField = metadata.fields.find(
        (field) => field.apiName === duplicate?.field && field.views.view,
      );
      const label = duplicateField?.label;
      setBanner(
        fieldConflictSummary(duplicate, label, t("serverErrors.messages.uniqueValue")) ??
          formSaveBannerMessage(error, t("records.form.sessionExpired")) ??
          (hidden.join(" ") || null),
      );
    } finally {
      saving.current = false;
    }
  };

  return (
    <RecordFilesProvider module={module}>
      <TopAlignedModal
        isOpen
        isDismissable={false}
        aria-labelledby={titleId}
        onOpenChange={(open) => {
          if (!open) onCancel();
        }}
      >
        {/* React submits bubble through portals: this form must not submit the one behind it. */}
        <form
          ref={formRef}
          noValidate
          className="record-form-dialog flex max-h-dvh flex-col gap-4 overflow-y-auto px-8 py-6"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
        >
          <h2 id={titleId} className="text-xl font-bold text-text-strong">
            {t("records.form.createTitle", { module: metadata.singularLabel })}
          </h2>
          {banner ? (
            <p role="alert" className="text-md text-danger">
              {banner}
            </p>
          ) : null}
          <div className="flex max-w-[480px] flex-col gap-4">
            {fields.map((field) => (
              <div key={field.apiName}>
                <FieldInput
                  field={dependent.offered(activeCurrencies(field, format), values)}
                  value={values[field.apiName] ?? null}
                  users={users.data?.map((user) => ({
                    id: user.userId,
                    name: user.name,
                    email: user.email,
                  }))}
                  errorMessage={errors[field.apiName]}
                  onChange={(value) => {
                    const cleared = dependent.cleared(values, { [field.apiName]: value });
                    setValues((current) => ({
                      ...current,
                      [field.apiName]: value,
                      ...cleared.writes,
                    }));
                    setErrors(({ [field.apiName]: _cleared, ...rest }) => ({
                      ...rest,
                      ...cleared.notes,
                    }));
                  }}
                />
                {field.dataType === "ownerlookup" && (
                  <OwnerThresholdNotice
                    module={module}
                    ownerId={(values[field.apiName] as string | null) ?? null}
                    users={users.data?.map(({ userId: id, name }) => ({ id, name }))}
                  />
                )}
                {field.tooltip && <p className="mt-1 text-sm text-text-muted">{field.tooltip}</p>}
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-3 max-md:flex-wrap">
            <Button
              variant="secondary"
              size="record"
              isDisabled={create.isPending}
              onPress={onCancel}
            >
              {t("common.actions.cancel")}
            </Button>
            <Button type="submit" size="record" isPending={create.isPending}>
              {t("common.actions.save")}
            </Button>
          </div>
        </form>
      </TopAlignedModal>
    </RecordFilesProvider>
  );
}
