"use client";

import { type FormEventHandler, type ReactNode, useId, useRef, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { ActivityFormDialog } from "@/components/records/form/activity-form-dialog";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";

export interface BulkFailure {
  id: string;
  message: string;
}

/**
 * Runs one write per record, in order. A failed record does not stop the others, and a second
 * run only repeats the failed ones, so a retry never writes the same record twice.
 */
export function useBulkRun(recordIds: readonly string[]) {
  const done = useRef(new Set<string>());
  const [progress, setProgress] = useState<number | null>(null);
  const [failures, setFailures] = useState<readonly BulkFailure[]>([]);

  async function run(work: (id: string) => Promise<void>): Promise<boolean> {
    if (progress !== null) return false;
    const failed: BulkFailure[] = [];
    setFailures([]);
    setProgress(done.current.size);
    for (const id of recordIds) {
      if (done.current.has(id)) continue;
      try {
        await work(id);
        done.current.add(id);
        setProgress(done.current.size);
      } catch (error) {
        failed.push({ id, message: error instanceof Error ? error.message : String(error) });
      }
    }
    setFailures(failed);
    setProgress(null);
    return failed.length === 0;
  }

  return { run, failures, progress, busy: progress !== null, doneCount: () => done.current.size };
}

/** Frame of the dialogs that write to every selected record (Mass Convert, Create Task). */
export function BulkDialog({
  title,
  confirmLabel,
  total,
  bulk,
  canConfirm = true,
  onConfirm,
  onClose,
  children,
  activity,
}: {
  title: string;
  confirmLabel: string;
  total: number;
  bulk: ReturnType<typeof useBulkRun>;
  canConfirm?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
  activity?: { more?: () => void };
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const submit: FormEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();
    if (canConfirm && !bulk.busy) onConfirm();
  };
  const contents = (
    <>
      {children}
      {bulk.failures.length > 0 ? (
        <div role="alert" className="text-sm text-danger">
          <p>{t("records.bulk.failed", { count: bulk.failures.length, total })}</p>
          <ul className="mt-1 list-disc pl-5">
            {[...new Set(bulk.failures.map((failure) => failure.message))].map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {bulk.progress !== null ? (
        <p role="status" className="text-sm text-text-muted">
          {t("records.bulk.progress", { count: bulk.progress, total })}
        </p>
      ) : null}
    </>
  );
  if (activity) {
    return (
      <ActivityFormDialog
        title={title}
        ready
        saveDisabled={!canConfirm}
        busy={bulk.busy}
        more={activity.more}
        onClose={onClose}
        onSubmit={submit}
      >
        {contents}
      </ActivityFormDialog>
    );
  }
  return (
    <ModalOverlay
      isOpen
      onOpenChange={(open) => {
        if (!open && !bulk.busy) onClose();
      }}
      isKeyboardDismissDisabled={bulk.busy}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="max-h-full w-(--size-dialog-width) max-w-full overflow-y-auto rounded-(--radius-create-menu) bg-surface p-6 shadow-lg outline-none">
        <AriaDialog aria-labelledby={titleId} className="outline-none">
          <Heading slot="title" id={titleId} className="mb-4 text-2xl font-bold text-text-strong">
            {title}
          </Heading>
          <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
            {contents}
            <div className="flex justify-end gap-3">
              <Button variant="secondary" size="sm" isDisabled={bulk.busy} onPress={onClose}>
                {t("common.actions.cancel")}
              </Button>
              <Button
                type="submit"
                size="sm"
                isDisabled={!canConfirm || bulk.busy}
                isPending={bulk.busy}
              >
                {confirmLabel}
              </Button>
            </div>
          </form>
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
