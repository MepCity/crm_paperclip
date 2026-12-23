"use client";

import { memberIdsOf, SERVICES } from "@crm/core/records/booking";
import { FieldInput } from "@/components/records/form/field-input";
import type { FormInputProps } from "@/components/records/form/form-model";
import { RecordChoice } from "@/components/ui/record-choice";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecord, useUserNames } from "@/lib/api/client/hooks";
import { referenceIdOf } from "./appointment-dialogs";
import { BookingTimes } from "./booking-times";

const useChosenService = (values: FormInputProps["values"]) => {
  const id = referenceIdOf(values.Service_Name);
  return { id, fields: useRecord(SERVICES, id ?? "").data?.fields };
};

/** The start, with the times the chosen service and member are still free. */
export function StartTimeInput({ values, ...props }: FormInputProps) {
  const start = typeof props.value === "string" ? props.value : null;
  return (
    <div className="flex flex-col gap-2">
      <FieldInput {...props} hideLabel />
      <BookingTimes
        serviceId={referenceIdOf(values.Service_Name)}
        start={start}
        memberId={typeof values.Owner === "string" ? values.Owner : null}
        disabled={props.disabled}
        onChoose={props.onChange}
      />
    </div>
  );
}

/** Who provides the service; left open, the first free member gets the appointment. */
export function MemberInput({ id, field, value, values, onChange, ...props }: FormInputProps) {
  const t = useUiTranslations();
  const names = useUserNames();
  const members = memberIdsOf(useChosenService(values).fields?.Members);
  return (
    <RecordChoice
      id={id}
      hideLabel
      label={field.label}
      value={typeof value === "string" ? value : null}
      options={[
        { value: null, label: t("commerce.booking.firstFree") },
        ...members.map((member) => ({ value: member, label: names[member] ?? member })),
      ]}
      onChange={onChange}
      disabled={props.disabled}
      errorMessage={props.errorMessage}
    />
  );
}

/** A choice only where the service is offered at both places. */
export function LocationInput({ values, ...props }: FormInputProps) {
  const t = useUiTranslations();
  const place = useChosenService(values).fields?.Location;
  if (place === "Business and Client Address") return <FieldInput {...props} hideLabel />;
  return (
    <p id={props.id} className="py-1.5 text-md text-text-muted">
      {typeof place === "string" ? place : t("commerce.booking.placeFixed")}
    </p>
  );
}
