"use client";

import { useId } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";

export type SeriesScope = "this" | "later";

/** Asks whether an edit or a deletion of a repeating activity reaches the later occurrences. */
export function SeriesScopeDialog({
  action,
  busy,
  errorMessage,
  onChoose,
  onCancel,
}: {
  action: "edit" | "delete";
  busy?: boolean;
  errorMessage?: string | null;
  onChoose: (scope: SeriesScope) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const descriptionId = useId();
  return (
    <ModalOverlay
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
      isKeyboardDismissDisabled={busy}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-(--size-dialog-width) max-w-full rounded-(--radius-create-menu) bg-surface p-6 shadow-lg outline-none">
        <Dialog role="alertdialog" aria-describedby={descriptionId} className="outline-none">
          <Heading slot="title" className="mb-3 text-2xl font-bold text-text-strong">
            {t(`records.series.${action}Title`)}
          </Heading>
          <p id={descriptionId} className="mb-4 text-md">
            {t(`records.series.${action}Message`)}
          </p>
          {errorMessage ? (
            <p role="alert" className="mb-3 text-sm text-danger">
              {errorMessage}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" size="record" isDisabled={busy} onPress={onCancel}>
              {t("common.actions.cancel")}
            </Button>
            {(["this", "later"] as const).map((scope) => (
              <Button
                key={scope}
                variant={action === "delete" ? "danger" : "primary"}
                size="record"
                isDisabled={busy}
                onPress={() => onChoose(scope)}
              >
                {t(scope === "this" ? "records.series.onlyThis" : "records.series.thisAndLater")}
              </Button>
            ))}
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
