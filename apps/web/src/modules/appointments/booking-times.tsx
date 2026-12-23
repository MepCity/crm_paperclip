"use client";

import { addDays, formatDate, formatTime, startOfZonedDay, zonedDay } from "@crm/core/format";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { useBookingTimes } from "./use-booking";

/** The free times of a service on the chosen day, in the reader's own zone; a click takes one. */
export function BookingTimes({
  serviceId,
  start,
  memberId,
  exceptId,
  disabled,
  onChoose,
}: {
  serviceId: string | undefined;
  start: string | null;
  /** Only the times this member is free. */
  memberId?: string | null;
  /** The appointment being moved. */
  exceptId?: string;
  disabled?: boolean;
  onChoose: (start: string) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const { timeZone } = format;
  const at = start ? Date.parse(start) : Number.NaN;
  const day = zonedDay(new Date(Number.isFinite(at) ? at : Date.now()), timeZone);
  const range = {
    from: new Date(startOfZonedDay(day, timeZone)).toISOString(),
    to: new Date(startOfZonedDay(addDays(day, 1), timeZone)).toISOString(),
  };
  const times = useBookingTimes(serviceId, range, exceptId);
  const note = "text-sm text-text-muted";
  if (!serviceId) return <p className={note}>{t("commerce.booking.times.chooseService")}</p>;
  if (times.isPending)
    return (
      <p role="status" className={note}>
        {t("commerce.booking.times.loading")}
      </p>
    );
  if (times.error)
    return (
      <p role="alert" className="text-sm text-danger">
        {t("commerce.booking.times.failed")}
      </p>
    );
  const slots = times.data.filter(({ memberIds }) => !memberId || memberIds.includes(memberId));
  const date = formatDate(day, format);
  if (!slots.length)
    return (
      <p role="status" className={note}>
        {t("commerce.booking.times.none", { date })}
      </p>
    );
  return (
    <fieldset className="min-w-0 border-0 p-0">
      <legend className={`${note} mb-1`}>{t("commerce.booking.times.label", { date })}</legend>
      <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto p-0.5">
        {slots.map((slot) => {
          const chosen = Date.parse(slot.start) === at;
          return (
            <Button
              key={slot.start}
              variant={chosen ? "primary" : "secondary"}
              size="compact"
              aria-pressed={chosen}
              isDisabled={disabled}
              onPress={() => onChoose(slot.start)}
            >
              {formatTime(slot.start, format)}
            </Button>
          );
        })}
      </div>
      <p className={`${note} mt-1`}>{t("commerce.booking.times.zone", { zone: timeZone })}</p>
    </fieldset>
  );
}
