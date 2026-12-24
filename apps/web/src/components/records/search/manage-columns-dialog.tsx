"use client";

import type { FieldDefinition } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { type ReactNode, useId, useMemo, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { MAX_SELECTED_COLUMNS } from "./column-limit";

export interface ManageColumnsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  moduleLabel: string;
  /** Replaces the title with the name of the module. */
  title?: string;
  /** Replaces "Cancel". */
  closeLabel?: string;
  allFields: readonly FieldDefinition[];
  selectedColumns: readonly string[];
  onSave: (columns: string[]) => void;
  /** Refuses to save without a column. */
  requireOne?: boolean;
  /** Always shown: ticked, marked with a star and not to be changed. */
  required?: readonly string[];
  /** Another choice that belongs to the save. */
  extra?: ReactNode;
}

export function ManageColumnsDialog({
  isOpen,
  onClose,
  moduleLabel,
  title,
  closeLabel,
  allFields,
  selectedColumns,
  onSave,
  requireOne = false,
  required = [],
  extra,
}: ManageColumnsDialogProps) {
  const t = useUiTranslations();
  const titleId = useId();
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<string[]>(() => [...selectedColumns]);

  // Synchronize when opening
  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setDraft([...selectedColumns]);
      setSearch("");
    }
  }

  // The shown columns come first, in their order on the list; ticking does not move a row.
  const orderedFields = useMemo(() => {
    const place = new Map(selectedColumns.map((name, index) => [name, index]));
    const rank = (field: FieldDefinition) => place.get(field.apiName) ?? place.size;
    return [...allFields].sort((a, b) => rank(a) - rank(b));
  }, [allFields, selectedColumns]);

  const filteredFields = useMemo(() => {
    const q = foldCase(search.trim());
    if (!q) return orderedFields;
    return orderedFields.filter(
      (f) => foldCase(f.label).includes(q) || foldCase(f.apiName).includes(q),
    );
  }, [orderedFields, search]);

  const atLimit = draft.length >= MAX_SELECTED_COLUMNS;

  function toggleField(apiName: string, isChecked: boolean) {
    if (isChecked) {
      if (draft.length < MAX_SELECTED_COLUMNS) {
        setDraft([...draft, apiName]);
      }
    } else {
      setDraft(draft.filter((col) => col !== apiName));
    }
  }

  function handleSave() {
    onSave(draft);
    onClose();
  }

  if (!isOpen) return null;

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-xl outline-none">
        <AriaDialog aria-labelledby={titleId} className="flex flex-col gap-4 outline-none">
          <Heading id={titleId} className="text-lg font-semibold text-text">
            {title ?? t("records.list.manageColumnsTitle", { module: moduleLabel })}
          </Heading>

          <div>
            <TextField
              label={t("records.list.searchFields")}
              hideLabel
              placeholder={t("common.actions.search")}
              value={search}
              onChange={setSearch}
              className="w-full"
            />
          </div>

          <fieldset
            className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1 py-1"
            aria-label={t("records.list.availableColumns")}
          >
            {filteredFields.map((field) => {
              const isChecked = draft.includes(field.apiName);
              const isRequired = required.includes(field.apiName);
              const isDisabled = isRequired || (!isChecked && atLimit);
              return (
                <div key={field.apiName} className="flex items-center">
                  <Checkbox
                    label={isRequired ? `${field.label} *` : field.label}
                    isSelected={isChecked}
                    isDisabled={isDisabled}
                    onChange={(checked) => toggleField(field.apiName, checked)}
                  />
                </div>
              );
            })}
            {filteredFields.length === 0 && (
              <p className="py-4 text-center text-sm text-text-muted">
                {t("records.list.noFieldsFound")}
              </p>
            )}
          </fieldset>

          {extra}

          <div className="flex justify-end gap-3 pt-2 border-t border-border">
            <Button variant="secondary" onPress={onClose}>
              {closeLabel ?? t("common.actions.cancel")}
            </Button>
            <Button
              variant="primary"
              isDisabled={requireOne && draft.length === 0}
              onPress={handleSave}
            >
              {t("common.actions.save")}
            </Button>
          </div>
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
