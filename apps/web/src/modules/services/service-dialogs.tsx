"use client";

import { startOfZonedDay, zonedDay } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import {
  APPOINTMENTS,
  CLOSURE_CHOICES,
  type ClosureChoice,
  closureEnd,
  DEFAULT_OPENING_HOURS,
  SERVICES,
} from "@crm/core/records/booking";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextCalendarField } from "@/components/ui/text-calendar-field";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRefreshModuleListData, useUpdateRecord } from "@/lib/api/client/hooks";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { useDateMask } from "@/lib/records/use-date-mask";
import { ActionDialog } from "../appointments/action-dialog";
import { ReasonFields } from "../appointments/appointment-dialogs";
import { useBookingSettings } from "../appointments/use-booking";

/** Closes a service for a while; what is already booked stays. */
export function ServiceUnavailableDialog({
  record,
  onClose,
}: {
  record: RecordData;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const mask = useDateMask();
  const update = useUpdateRecord(SERVICES);
  const settings = useBookingSettings();
  const [choice, setChoice] = useState<ClosureChoice>("day");
  const [lastDay, setLastDay] = useState("");
  const until = settings.data
    ? closureEnd(
        choice,
        new Date(),
        {
          timeZone: settings.data.timeZone,
          weekStartsOn: settings.data.hours.weekStartsOn ?? DEFAULT_OPENING_HOURS.weekStartsOn,
        },
        mask.toModel(lastDay) ?? undefined,
      )
    : null;
  return (
    <ActionDialog
      title={t("commerce.booking.unavailableTitle")}
      submitLabel={t("commerce.booking.unavailable")}
      disabled={!until}
      fields={["Unavailable_Till"]}
      onClose={onClose}
      onSubmit={async () => {
        await update.mutateAsync({ id: record.id, input: { Unavailable_Till: until } });
        toast({ variant: "success", title: t("commerce.booking.closed") });
      }}
    >
      {(errors, busy) => (
        <>
          <p className="text-md">{t("commerce.booking.unavailableText")}</p>
          <RadioGroup
            label={t("commerce.booking.until")}
            isDisabled={busy}
            isInvalid={Boolean(errors.Unavailable_Till)}
            errorMessage={errors.Unavailable_Till}
            validationBehavior="aria"
            value={choice}
            onChange={(next) => setChoice(next as ClosureChoice)}
            options={CLOSURE_CHOICES.map((value) => ({
              value,
              label: t(`commerce.booking.untilChoices.${value}`),
            }))}
          />
          {choice === "date" ? (
            <TextCalendarField
              label={t("commerce.booking.lastDay")}
              type="text"
              placeholder={mask.placeholder}
              value={lastDay}
              isDisabled={busy}
              validationBehavior="aria"
              onChange={setLastDay}
            />
          ) : null}
        </>
      )}
    </ActionDialog>
  );
}

/** Takes a service out of use from a day on, and settles what is booked after it. */
export function ServiceRetireDialog({
  record,
  onClose,
}: {
  record: RecordData;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const mask = useDateMask();
  const { timeZone: ownZone } = useFormat();
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const refreshServices = useRefreshModuleListData(SERVICES);
  const refreshAppointments = useRefreshModuleListData(APPOINTMENTS);
  const settings = useBookingSettings();
  const zone = settings.data?.timeZone ?? ownZone;
  const [day, setDay] = useState(() => mask.toDisplay(zonedDay(new Date(), zone)));
  const [pending, setPending] = useState<"keep" | "cancel">("keep");
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const chosen = mask.toModel(day);
  const from = chosen ? new Date(startOfZonedDay(chosen, zone)).toISOString() : null;
  const booked = useQuery({
    queryKey: ["service-pending", orgSlug, record.id, from],
    queryFn: async () => (await service.pendingAppointments?.(record.id, from ?? ""))?.length ?? 0,
    enabled: Boolean(from),
    gcTime: 0,
  });
  const cancelling = pending === "cancel" && Boolean(booked.data);
  return (
    <ActionDialog
      title={t("commerce.booking.retire")}
      submitLabel={t("commerce.booking.retire")}
      disabled={!from}
      fields={["Not_In_Use_From", "Cancellation_Reason", "Cancellation_Note"]}
      onClose={onClose}
      onSubmit={async () => {
        if (!service.retireService) throw new Error("Retiring a service needs the server.");
        const result = await service.retireService(record.id, {
          from: from ?? "",
          pending: cancelling ? "cancel" : "keep",
          ...(cancelling ? { reason: reason ?? "", note } : {}),
        });
        refreshServices();
        refreshAppointments();
        toast({
          variant: "success",
          title: t("commerce.booking.retired"),
          ...(result.cancelled
            ? { message: t("commerce.booking.retiredCancelled", { count: result.cancelled }) }
            : {}),
        });
      }}
    >
      {(errors, busy) => (
        <>
          <p className="text-md">{t("commerce.booking.retireText")}</p>
          <TextCalendarField
            label={t("commerce.booking.retireFrom")}
            type="text"
            placeholder={mask.placeholder}
            value={day}
            isDisabled={busy}
            isInvalid={Boolean(errors.Not_In_Use_From)}
            errorMessage={errors.Not_In_Use_From}
            validationBehavior="aria"
            onChange={setDay}
          />
          {booked.data === undefined ? null : (
            <p role="status" className="text-sm text-text-muted">
              {t("commerce.booking.pendingCount", { count: booked.data })}
            </p>
          )}
          {booked.data ? (
            <RadioGroup
              label={t("commerce.booking.pending")}
              isDisabled={busy}
              value={pending}
              onChange={(next) => setPending(next as "keep" | "cancel")}
              options={[
                { value: "keep", label: t("commerce.booking.keepPending") },
                { value: "cancel", label: t("commerce.booking.cancelPending") },
              ]}
            />
          ) : null}
          {cancelling ? (
            <>
              <ReasonFields
                prefix="Cancellation"
                reason={reason}
                note={note}
                onReason={setReason}
                onNote={setNote}
                errors={errors}
                disabled={busy}
              />
              <p className="text-sm text-text-muted">{t("commerce.booking.notNotified")}</p>
            </>
          ) : null}
        </>
      )}
    </ActionDialog>
  );
}
