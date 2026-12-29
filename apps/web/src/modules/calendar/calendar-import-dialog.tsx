"use client";

import type { RecordService } from "@crm/core/records";
import { useEffect, useState } from "react";
import { Dialog, Heading, Modal } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import { useUiTranslations } from "@/i18n/client-provider";
import { importEvents } from "./calendar-transfer";
import { ICS_MAX_BYTES, IcsError, type IcsEvent, readIcs } from "./ics";

export function CalendarImportDialog({
  isOpen,
  onClose,
  onImported,
  service,
  ownerId,
  timeZone,
  seriesTimeZone,
}: {
  isOpen: boolean;
  onClose: () => void;
  onImported: () => void;
  service: RecordService;
  ownerId: string;
  timeZone: string;
  /** The clock repeating meetings are made by. */
  seriesTimeZone?: string | undefined;
}) {
  const t = useUiTranslations();
  const [events, setEvents] = useState<IcsEvent[] | null>(null);
  const [unreadable, setUnreadable] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (isOpen) {
      setEvents(null);
      setUnreadable(0);
      setMessage(null);
    }
  }, [isOpen]);

  async function choose(file: File | undefined) {
    setEvents(null);
    setUnreadable(0);
    setMessage(null);
    if (!file) return;
    if (file.size > ICS_MAX_BYTES) {
      setMessage(t("modules.calendar.importTooLarge"));
      return;
    }
    try {
      const read = readIcs(await file.text(), timeZone, seriesTimeZone);
      setEvents(read.events);
      setUnreadable(read.unreadable);
    } catch (error) {
      setMessage(
        t(
          error instanceof IcsError && error.reason === "tooManyEvents"
            ? "modules.calendar.importTooMany"
            : "modules.calendar.importNotCalendar",
        ),
      );
    }
  }

  async function run() {
    if (!events) return;
    setBusy(true);
    try {
      const result = await importEvents(service, events, ownerId);
      setEvents(null);
      setMessage(
        [
          t("modules.calendar.importDone", { ...result }),
          ...(result.firstOnly
            ? [t("modules.calendar.importFirstOnly", { count: result.firstOnly })]
            : []),
        ].join(" "),
      );
      onImported();
    } catch {
      // The chosen file stays, so the same button tries again; what was added is then skipped.
      setMessage(t("modules.calendar.importFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogOverlay
      isOpen={isOpen}
      isDismissable={!busy}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal className="w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-lg outline-none">
        <Dialog className="outline-none" data-testid="calendar-import">
          <Heading slot="title" className="text-lg font-semibold text-text">
            {t("modules.calendar.importTitle")}
          </Heading>
          <p className="mt-1 text-sm text-text-muted">{t("modules.calendar.importHint")}</p>
          <label className="mt-4 flex flex-col gap-1 text-sm">
            <span>{t("modules.calendar.importFile")}</span>
            <input
              type="file"
              accept=".ics,text/calendar"
              disabled={busy}
              onChange={(event) => void choose(event.target.files?.[0])}
            />
          </label>
          {events ? (
            <p className="mt-3 text-sm">
              {t("modules.calendar.importFound", { count: events.length })}
            </p>
          ) : null}
          {unreadable ? (
            <p className="mt-1 text-sm">
              {t("modules.calendar.importUnreadable", { count: unreadable })}
            </p>
          ) : null}
          {message ? (
            <p role="status" className="mt-3 text-sm">
              {message}
            </p>
          ) : null}
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="secondary" isDisabled={busy} onPress={onClose}>
              {t("common.actions.close")}
            </Button>
            <Button
              variant="primary"
              isDisabled={!events || events.length === 0 || busy}
              isPending={busy}
              onPress={() => void run()}
            >
              {t("modules.calendar.importRun")}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </DialogOverlay>
  );
}
