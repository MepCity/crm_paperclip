"use client";

import { useEffect, useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";

export type CreatedImportField = { column: number; apiName: string; label: string };

/**
 * Creates single line fields for unmapped import columns through the module's field service,
 * so the import can fill them. Columns start chosen; the column header becomes the field label.
 */
export function CreateFieldsDialog({
  isOpen,
  columns,
  onCreate,
  onCreated,
  onClose,
}: {
  isOpen: boolean;
  columns: readonly { column: number; header: string }[];
  onCreate: (columns: { column: number; header: string }[]) => Promise<CreatedImportField[]>;
  onCreated: (created: CreatedImportField[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (isOpen) {
      setChosen(new Set(columns.filter((c) => c.header.trim()).map((c) => c.column)));
      setError(null);
    }
  }, [isOpen, columns]);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const created = await onCreate(columns.filter((c) => chosen.has(c.column)));
      onCreated(created);
      onClose();
    } catch (failure) {
      setError(
        t("records.transfer.createFieldsFailed", {
          reason: failure instanceof Error && failure.message ? failure.message : "—",
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalOverlay
      isOpen={isOpen}
      isDismissable={!busy}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-lg outline-none">
        <Dialog className="outline-none" data-testid="create-import-fields">
          <Heading slot="title" className="text-lg font-semibold text-text">
            {t("records.transfer.createFieldsTitle")}
          </Heading>
          <p className="mt-1 text-sm text-text-muted">{t("records.transfer.createFieldsHint")}</p>
          {columns.length === 0 ? (
            <p className="mt-4 text-sm">{t("records.transfer.createFieldsNone")}</p>
          ) : (
            <ul className="mt-4 flex max-h-[50vh] flex-col gap-1 overflow-auto">
              {columns.map(({ column, header }) => (
                <li key={column}>
                  <Checkbox
                    label={header || "—"}
                    aria-label={t("records.transfer.createFieldFor", { column: header })}
                    isDisabled={!header.trim() || busy}
                    isSelected={chosen.has(column)}
                    onChange={(selected) =>
                      setChosen((current) => {
                        const next = new Set(current);
                        if (selected) next.add(column);
                        else next.delete(column);
                        return next;
                      })
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          {error ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="secondary" isDisabled={busy} onPress={onClose}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              variant="primary"
              isDisabled={busy || chosen.size === 0}
              isPending={busy}
              onPress={() => void create()}
            >
              {t("records.transfer.createFieldsSubmit")}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
