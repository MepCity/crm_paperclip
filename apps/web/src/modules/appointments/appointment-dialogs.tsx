"use client";

import type { ModuleRecordReference, RecordData, RecordInput } from "@crm/core/records";
import {
  APPOINTMENTS,
  type AppointmentStatus,
  CHANGE_REASONS,
  MAX_RESCHEDULES,
  SERVICES,
} from "@crm/core/records/booking";
import { useId, useState } from "react";
import { DateTimeInput } from "@/components/records/form/datetime-input";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextArea } from "@/components/ui/text-area";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecord, useUpdateRecord } from "@/lib/api/client/hooks";
import { ActionDialog } from "./action-dialog";
import { BookingTimes } from "./booking-times";
import { useBookingSettings } from "./use-booking";

export type AppointmentAction = "complete" | "reschedule" | "cancel";

/** What can still be done with an appointment. */
export function appointmentActions(record: Pick<RecordData, "fields">): AppointmentAction[] {
  const status = record.fields.Status as AppointmentStatus;
  if (status !== "Scheduled" && status !== "Overdue") return [];
  return Number(record.fields.Rescheduled_Count ?? 0) < MAX_RESCHEDULES
    ? ["complete", "reschedule", "cancel"]
    : ["complete", "cancel"];
}
export const APPOINTMENT_ACTION_LABELS = {
  complete: "commerce.booking.complete",
  reschedule: "commerce.booking.reschedule",
  cancel: "commerce.booking.cancelAppointment",
} as const satisfies Record<AppointmentAction, MessageKey>;
const DONE = {
  complete: "commerce.booking.completed",
  reschedule: "commerce.booking.rescheduled",
  cancel: "commerce.booking.cancelled",
} as const satisfies Record<AppointmentAction, MessageKey>;

export const referenceIdOf = (value: unknown): string | undefined => {
  const id = (value as ModuleRecordReference | null | undefined)?.id;
  return typeof id === "string" && id ? id : undefined;
};

/** Why something changed: who asked for it, and in what words. */
export function ReasonFields({
  prefix,
  reason,
  note,
  onReason,
  onNote,
  errors,
  disabled,
}: {
  prefix: "Reschedule" | "Cancellation";
  reason: string | null;
  note: string;
  onReason: (value: string) => void;
  onNote: (value: string) => void;
  errors: Readonly<Record<string, string>>;
  disabled: boolean;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const reasonError = errors[`${prefix}_Reason`];
  const noteError = errors[`${prefix}_Note`];
  return (
    <>
      <RadioGroup
        label={t("commerce.booking.reason")}
        orientation="horizontal"
        isRequired
        validationBehavior="aria"
        isDisabled={disabled}
        isInvalid={Boolean(reasonError)}
        errorMessage={reasonError}
        value={reason}
        onChange={onReason}
        options={CHANGE_REASONS.map((value) => ({
          value,
          label: display.getPicklistOptionLabel(APPOINTMENTS, `${prefix}_Reason`, {
            storedValue: value,
            displayValue: value,
          }),
        }))}
      />
      <TextArea
        label={t("commerce.booking.note")}
        isRequired
        validationBehavior="aria"
        isDisabled={disabled}
        isInvalid={Boolean(noteError)}
        errorMessage={noteError}
        value={note}
        onChange={onNote}
      />
    </>
  );
}

export function AppointmentDialog({
  record,
  action,
  start: chosen,
  onClose,
}: {
  record: RecordData;
  action: AppointmentAction;
  /** The time a reschedule starts from, such as where it was dragged to. */
  start?: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const update = useUpdateRecord(APPOINTMENTS);
  const startId = useId();
  const { fields } = record;
  const serviceId = referenceIdOf(fields.Service_Name);
  const settings = useBookingSettings();
  const service = useRecord(SERVICES, action === "complete" ? (serviceId ?? "") : "");
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [start, setStart] = useState<string | null>(
    chosen ?? String(fields.Appointment_Start_Time),
  );
  const [jobSheet, setJobSheet] = useState(String(fields.Job_Sheet ?? ""));
  const withJobSheet =
    settings.data?.preferences.useJobSheet === true &&
    service.data?.fields.Job_Sheet_Required === true;

  const input = (): RecordInput => {
    if (action === "complete")
      return { Status: "Completed", ...(withJobSheet ? { Job_Sheet: jobSheet || null } : {}) };
    if (action === "cancel")
      return { Status: "Cancelled", Cancellation_Reason: reason, Cancellation_Note: note || null };
    return {
      Appointment_Start_Time: start,
      Reschedule_Reason: reason,
      Reschedule_Note: note || null,
    };
  };
  const unmoved =
    action === "reschedule" &&
    (!start || Date.parse(start) === Date.parse(String(fields.Appointment_Start_Time)));
  const reasonProps = { reason, note, onReason: setReason, onNote: setNote };
  const hint = "text-sm text-text-muted";
  return (
    <ActionDialog
      title={t(APPOINTMENT_ACTION_LABELS[action])}
      submitLabel={t(APPOINTMENT_ACTION_LABELS[action])}
      cancelLabel={action === "cancel" ? t("commerce.booking.keepAppointment") : undefined}
      danger={action === "cancel"}
      disabled={unmoved || (action === "complete" && settings.isPending)}
      fields={[
        "Appointment_Start_Time",
        "Reschedule_Reason",
        "Reschedule_Note",
        "Cancellation_Reason",
        "Cancellation_Note",
        "Job_Sheet",
      ]}
      onClose={onClose}
      onSubmit={async () => {
        await update.mutateAsync({ id: record.id, input: input() });
        toast({ variant: "success", title: t(DONE[action]) });
      }}
    >
      {(errors, busy) => (
        <>
          {action === "complete" ? (
            <p className="text-md">
              {t("commerce.booking.completeText", { name: String(fields.Appointment_Name) })}
            </p>
          ) : null}
          {action === "complete" && withJobSheet ? (
            <TextArea
              label={t("commerce.booking.jobSheet")}
              isRequired
              validationBehavior="aria"
              isDisabled={busy}
              isInvalid={Boolean(errors.Job_Sheet)}
              errorMessage={errors.Job_Sheet}
              value={jobSheet}
              onChange={setJobSheet}
            />
          ) : null}
          {action === "reschedule" ? (
            <div className="flex flex-col gap-2">
              <label className="record-label text-md" htmlFor={startId}>
                {t("commerce.booking.newTime")}
              </label>
              <DateTimeInput
                id={startId}
                label={t("commerce.booking.newTime")}
                value={start}
                required
                disabled={busy}
                errorMessage={errors.Appointment_Start_Time}
                onChange={setStart}
              />
              <BookingTimes
                serviceId={serviceId}
                start={start}
                memberId={String(fields.Owner)}
                exceptId={record.id}
                disabled={busy}
                onChoose={setStart}
              />
            </div>
          ) : null}
          {action === "complete" ? null : (
            <ReasonFields
              prefix={action === "cancel" ? "Cancellation" : "Reschedule"}
              {...reasonProps}
              errors={errors}
              disabled={busy}
            />
          )}
          {action === "reschedule" ? (
            <p className={hint}>
              {t("commerce.booking.reschedulesLeft", {
                count: MAX_RESCHEDULES - Number(fields.Rescheduled_Count ?? 0),
              })}
            </p>
          ) : null}
          {action === "complete" ? null : (
            <p className={hint}>{t("commerce.booking.notNotified")}</p>
          )}
        </>
      )}
    </ActionDialog>
  );
}
