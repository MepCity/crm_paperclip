"use client";

import { IMPORTED_FIELD_TYPES, type ImportedFieldType } from "@crm/core/transfer/mapping";
import { useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";

export type CreatedImportField = {
  column: number;
  apiName: string;
  label: string;
  type?: string;
};
/** A column without a field; `type` is what its values look like. */
export type UnmappedColumn = { column: number; header: string; type: ImportedFieldType };

interface CreateFieldsProps {
  columns: readonly UnmappedColumn[];
  onCreate: (columns: UnmappedColumn[]) => Promise<CreatedImportField[]>;
  onCreated: (created: CreatedImportField[]) => void;
  onClose: () => void;
}

/**
 * Creates fields for unmapped import columns through the module's field service, so the import
 * can fill them. Columns start chosen; the column header becomes the field label.
 */
export function CreateFieldsDialog({
  isOpen,
  onClose,
  ...props
}: CreateFieldsProps & { isOpen: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <ModalOverlay
      isOpen={isOpen}
      isDismissable={!busy}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-full max-w-xl rounded-lg border border-border bg-surface p-6 shadow-lg outline-none">
        <CreateFields {...props} onClose={onClose} busy={busy} onBusyChange={setBusy} />
      </Modal>
    </ModalOverlay>
  );
}

function CreateFields({
  columns,
  onCreate,
  onCreated,
  onClose,
  busy,
  onBusyChange: setBusy,
}: CreateFieldsProps & { busy: boolean; onBusyChange(busy: boolean): void }) {
  const t = useUiTranslations();
  const [chosen, setChosen] = useState(
    () => new Set(columns.filter((c) => c.header.trim()).map((c) => c.column)),
  );
  const [types, setTypes] = useState<Readonly<Record<number, ImportedFieldType>>>({});
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const created = await onCreate(
        columns
          .filter((c) => chosen.has(c.column))
          .map((c) => ({ ...c, type: types[c.column] ?? c.type })),
      );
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
    <Dialog className="outline-none" data-testid="create-import-fields">
      <Heading slot="title" className="text-lg font-semibold text-text">
        {t("records.transfer.createFieldsTitle")}
      </Heading>
      <p className="mt-1 text-sm text-text-muted">{t("records.transfer.createFieldsHint")}</p>
      {columns.length === 0 ? (
        <p className="mt-4 text-sm">{t("records.transfer.createFieldsNone")}</p>
      ) : (
        <ul className="mt-4 flex max-h-[50vh] flex-col gap-1 overflow-auto">
          {columns.map(({ column, header, type }) => (
            <li key={column} className="flex items-center justify-between gap-4">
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
              <div className="w-48 shrink-0">
                <Select
                  hideLabel
                  label={t("records.transfer.createFieldType", { column: header })}
                  items={IMPORTED_FIELD_TYPES.map((id) => ({
                    id,
                    name: t(`settings.fieldEditor.kinds.${id}`),
                  }))}
                  selectedKey={types[column] ?? type}
                  isDisabled={!chosen.has(column) || busy}
                  onSelectionChange={(key) =>
                    setTypes((current) => ({ ...current, [column]: key as ImportedFieldType }))
                  }
                >
                  {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
                </Select>
              </div>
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
  );
}
