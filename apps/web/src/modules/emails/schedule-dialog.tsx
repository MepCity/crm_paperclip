"use client";

import { isAppError } from "@crm/core/errors";
import { instantOfWallTime, wallTimeOf } from "@crm/core/time-zone";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";

const HOUR = 3_600_000;

/** Asks for the day and time a message is to be sent; `onSchedule` gets the moment as ISO text. */
export function ScheduleDialog({
  title,
  confirmLabel,
  at,
  onSchedule,
  onClose,
}: {
  title: string;
  confirmLabel: string;
  /** The time it has now; the next full hour otherwise. */
  at?: string;
  /** A rejection keeps the dialog open and is shown in it. */
  onSchedule: (at: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const titleId = useId();
  const [now] = useState(() => new Date());
  const [start] = useState(() => {
    const given = at ? new Date(at) : null;
    const next = new Date((Math.floor(now.getTime() / HOUR) + 1) * HOUR);
    return wallTimeOf(given && given > now ? given : next, timeZone);
  });
  const [date, setDate] = useState<string | null>(start.slice(0, 10));
  const [time, setTime] = useState(start.slice(11, 16));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function confirm() {
    const chosen = date && time ? instantOfWallTime(`${date}T${time}`, timeZone) : null;
    if (!chosen || !(chosen.getTime() > Date.now())) {
      setError(t("modules.emails.scheduleFuture"));
      return;
    }
    setError("");
    setPending(true);
    try {
      await onSchedule(chosen.toISOString());
    } catch (failure) {
      setError(isAppError(failure) ? failure.message : t("modules.emails.actionFailed"));
      setPending(false);
    }
  }

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      panelStyle={{ width: "min(480px,95vw)" }}
      onOpenChange={(open) => !open && !pending && onClose()}
    >
      <div className="space-y-4 p-6 text-text">
        <h2 id={titleId} className="text-xl font-semibold">
          {title}
        </h2>
        <div className="flex flex-wrap items-end gap-4">
          <DatePicker
            label={t("modules.emails.scheduleDate")}
            value={date}
            minValue={wallTimeOf(now, timeZone).slice(0, 10)}
            onChange={setDate}
          />
          <Labeled label={t("modules.emails.scheduleTime")}>
            <input
              type="time"
              className={controlClass}
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </Labeled>
        </div>
        <p className="text-sm text-text-muted">
          {t("modules.emails.scheduleZone", { zone: timeZone })}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" isDisabled={pending} onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button variant="primary" isPending={pending} onPress={() => void confirm()}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
