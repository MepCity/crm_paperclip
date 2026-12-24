"use client";

import { isAppError } from "@crm/core/errors";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { SendTimeFields, useSendTime } from "./send-time";

/** Asks for the day and time a message is to be sent; `onSchedule` gets the moment as ISO text. */
export function ScheduleDialog({
  title,
  confirmLabel,
  at,
  extra,
  onSchedule,
  onClose,
}: {
  title: string;
  confirmLabel: string;
  /** The time it has now; the next full hour otherwise. */
  at?: string;
  /** One more way out, such as taking the time back. A rejection is shown as well. */
  extra?: { label: string; onPress: () => Promise<void> };
  /** A rejection keeps the dialog open and is shown in it. */
  onSchedule: (at: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const when = useSendTime(at);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function confirm() {
    const chosen = when.chosen();
    if (chosen) await run(() => onSchedule(chosen));
    else setError(t("modules.emails.scheduleFuture"));
  }
  async function run(work: () => void | Promise<void>) {
    setError("");
    setPending(true);
    try {
      await work();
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
        <SendTimeFields value={when} />
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          {extra ? (
            <Button
              variant="ghost"
              className="mr-auto"
              isDisabled={pending}
              onPress={() => void run(extra.onPress)}
            >
              {extra.label}
            </Button>
          ) : null}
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
