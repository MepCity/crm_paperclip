"use client";

import { ValidationError } from "@crm/core/errors";
import type { FieldValue } from "@crm/core/records";
import { APPOINTMENTS } from "@crm/core/records/booking";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import {
  defaultFormValues,
  formPayload,
  initialFormValues,
  normalizeFormValue,
} from "@/components/records/form/form-model";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useCreateRecord, useModule } from "@/lib/api/client/hooks";
import { useClientRecordService } from "@/lib/api/client/provider";
import { useUnsavedWork } from "@/lib/api/client/unsaved-work";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { recordLayoutState } from "@/lib/records/record-rules";
import { ActionDialog } from "./action-dialog";
import { referenceIdOf } from "./appointment-dialogs";
import { appointmentsFormRules, defaultStart, serviceFill } from "./form-rules";

/** The reference window's fields in its order; member and place come from the service. */
const WINDOW_FIELDS = [
  "Appointment_For",
  "Contact_Name",
  "Service_Name",
  "Owner",
  "Location",
  "Address",
  "Appointment_Start_Time",
  "Appointment_Name",
  "Additional_Information",
];

export interface AppointmentInformationDialogProps {
  orgSlug: string;
  currentUserId: string;
  onClose: () => void;
  /** Values that replace the defaults, such as the customer whose page is open. */
  initialValues?: Readonly<Record<string, FieldValue>>;
  /** Called instead of opening the new appointment, so that the caller stays where it is. */
  onCreated?: (recordId: string) => void;
}

/** Appointment Information window: books one appointment. */
export function AppointmentInformationDialog({
  orgSlug,
  currentUserId,
  onClose,
  initialValues,
  onCreated,
}: AppointmentInformationDialogProps) {
  const t = useUiTranslations();
  const texts = useValidationTexts();
  const { timeZone } = useFormat();
  const router = useRouter();
  const service = useClientRecordService();
  const adapter = useMetadataDisplayAdapter();
  const raw = useModule(APPOINTMENTS).data;
  const metadata = raw && adapter.adaptModule(raw);
  const create = useCreateRecord(APPOINTMENTS);
  const [values, setValues] = useState<Record<string, FieldValue>>(() => ({
    Appointment_Start_Time: defaultStart(timeZone),
    ...initialValues,
  }));
  useUnsavedWork(true);

  const entered = Object.fromEntries(
    (metadata?.fields ?? []).flatMap((field) =>
      field.apiName in values
        ? [[field.apiName, normalizeFormValue(field, values[field.apiName])]]
        : [],
    ),
  );
  const ruled =
    metadata && recordLayoutState(metadata, entered, { userId: currentUserId, timeZone });
  const hidden = appointmentsFormRules.dynamic?.(values).hidden ?? [];
  const names = [
    ...WINDOW_FIELDS,
    // Fields the organization added to its short forms or made mandatory.
    ...(metadata?.fields ?? [])
      .filter(
        (field) =>
          !WINDOW_FIELDS.includes(field.apiName) &&
          field.views.create &&
          (field.views.quickCreate || field.required || ruled?.required.has(field.apiName)),
      )
      .map((field) => field.apiName),
  ];
  const fields = names.flatMap((name) => {
    const field = metadata?.fields.find((candidate) => candidate.apiName === name);
    if (!field || hidden.includes(name) || ruled?.hidden.has(name)) return [];
    return [ruled?.required.has(name) ? { ...field, required: true } : field];
  });

  const change = (name: string, value: FieldValue) => {
    setValues((current) => ({ ...current, [name]: value }));
    const id = name === "Service_Name" ? referenceIdOf(value) : undefined;
    if (id)
      // The place decides whether an address is asked; the service itself fills the rest.
      void service.get("Services__s", id).then(
        (picked) =>
          setValues((current) =>
            referenceIdOf(current.Service_Name) === id
              ? { ...current, ...serviceFill(picked.fields) }
              : current,
          ),
        () => {},
      );
  };

  return (
    <ActionDialog
      title={t("metadata.sections.Appointment Information")}
      submitLabel={t("common.actions.save")}
      disabled={!metadata}
      fields={fields.map((field) => field.apiName)}
      onClose={onClose}
      onSubmit={async () => {
        const invalid = validateRecordForm(fields, values, (field) => field.label, texts);
        if (Object.keys(invalid).length)
          throw new ValidationError(
            Object.fromEntries(Object.entries(invalid).map(([name, text]) => [name, [text]])),
          );
        const start = initialFormValues(fields, {
          ...defaultFormValues(fields, timeZone),
          ...values,
        });
        const saved = await create.mutateAsync(formPayload(fields, start));
        if (onCreated) onCreated(saved.id);
        else router.push(moduleRecordPath(orgSlug, APPOINTMENTS, saved.id));
      }}
    >
      {(errors, busy) =>
        metadata ? (
          fields.map((field) => {
            const Input = appointmentsFormRules.inputs?.[field.apiName];
            const id = `appointment-${field.apiName}`;
            const props = {
              id,
              field,
              value: values[field.apiName] ?? null,
              onChange: (next: FieldValue) => change(field.apiName, next),
              errorMessage: errors[field.apiName],
              disabled: busy,
            };
            return (
              <div key={field.apiName} data-form-field={field.apiName}>
                {Input ? (
                  <>
                    <label htmlFor={id} className="record-label text-md">
                      {field.label}
                      {field.required ? <span aria-hidden> *</span> : null}
                    </label>
                    <Input {...props} values={values} />
                  </>
                ) : (
                  <FieldInput {...props} />
                )}
              </div>
            );
          })
        ) : (
          <p role="status">{t("records.utilities.loading")}</p>
        )
      }
    </ActionDialog>
  );
}
