"use client";

import type { ImportUndoEffect } from "@crm/core";
import { isAppError } from "@crm/core/errors";
import { useEffect, useRef, useState } from "react";
import { useRelatedRecords } from "@/components/records/delete-note";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

/** Counts first what would be deleted; exactly what was shown is what the server may delete. */
export function UndoImportDialog({
  load,
  isOpen,
  onOpenChange,
  onConfirm,
}: {
  load: () => Promise<ImportUndoEffect>;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (confirmed: string) => Promise<void>;
}) {
  const t = useUiTranslations();
  const { counted } = useRelatedRecords();
  const [effect, setEffect] = useState<ImportUndoEffect | null>(null);
  const [counting, setCounting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const textOf = (e: unknown) =>
    e instanceof Error ? e.message : t("records.transfer.undoFailed");
  const count = async () => {
    setCounting(true);
    setEffect(null);
    try {
      setEffect(await load());
    } catch (e) {
      setError(textOf(e));
    } finally {
      setCounting(false);
    }
  };
  const first = useRef(count);
  useEffect(() => {
    void first.current();
  }, []);
  const { related = [], hidden, refusal } = effect ?? {};
  return (
    <ConfirmDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={t("records.transfer.undoTitle")}
      message={
        effect
          ? t("records.transfer.undoMessage", { count: effect.imported })
          : counting
            ? t("records.transfer.undoCounting")
            : ""
      }
      details={
        effect ? (
          <div className="mb-(--size-confirm-dialog-message-actions-gap) text-md font-normal text-confirm-dialog-body">
            {related.length ? (
              <p>{t("records.transfer.undoRelated", { records: counted(related) })}</p>
            ) : null}
            {hidden ? <p className="mt-2">{t("records.transfer.undoHidden")}</p> : null}
            {!related.length && !hidden ? <p>{t("records.transfer.undoRelatedNone")}</p> : null}
            {refusal ? (
              <p role="status" className="mt-2 text-danger">
                {t(`serverErrors.messages.${refusal.key}` as MessageKey, { ...refusal.values })}
              </p>
            ) : null}
          </div>
        ) : null
      }
      confirmLabel={t("records.transfer.undoTitle")}
      cancelLabel={t("records.transfer.cancel")}
      tone="danger"
      busy={counting}
      errorMessage={error}
      onConfirm={async () => {
        setError(null);
        if (!effect) {
          await count();
          throw new Error("Nothing was shown to confirm yet.");
        }
        try {
          await onConfirm(effect.fingerprint);
        } catch (e) {
          setError(textOf(e));
          if (isAppError(e) && e.code === "undo_unconfirmed") await count();
          throw e;
        }
      }}
    />
  );
}
