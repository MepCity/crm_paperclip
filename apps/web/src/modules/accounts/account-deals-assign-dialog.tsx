"use client";

import type { ModuleRecordReference } from "@crm/core/records";
import { useState } from "react";
import { FormErrorBanner } from "@/components/records/form/form-error-banner";
import { SelectRecordDialog } from "@/components/records/form/select-record-dialog";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUpdateRecord, useUserNames } from "@/lib/api/client/hooks";

export interface AccountDealsAssignDialogProps {
  onClose: () => void;
  account: { id: string; name: string };
  /** Deals (default) or another kind of record that belongs to an account. */
  module?: AccountChildModule;
  /** `assign` links records to the account; `unlink` removes the account's own records from it. */
  mode?: "assign" | "unlink";
}

export type AccountChildModule = "Deals" | "Contacts" | "Cases" | "Quotes" | "Invoices";

const NAME_FIELD = {
  Deals: "Deal_Name",
  Contacts: "Full_Name",
  Cases: "Subject",
  Quotes: "Subject",
  Invoices: "Subject",
} as const;

const TITLE = {
  Deals: "crm.accounts.assignDeals.title",
  Contacts: "crm.accounts.assignContacts.title",
  Cases: "crm.accounts.assignCases.title",
  Quotes: "crm.accounts.assignQuotes.title",
  Invoices: "crm.accounts.assignInvoices.title",
} as const satisfies Record<AccountChildModule, MessageKey>;

const FAILED = {
  Deals: "crm.accounts.assignDeals.assignError",
  Contacts: "crm.accounts.assignContacts.assignError",
  Cases: "crm.accounts.assignCases.assignError",
  Quotes: "crm.accounts.assignQuotes.assignError",
  Invoices: "crm.accounts.assignInvoices.assignError",
} as const satisfies Record<AccountChildModule, MessageKey>;

/**
 * Assigns existing records to this account, or removes contacts from it, with the shared record
 * picker: every record can be reached by search or paging. The reference window was not observed.
 */
export function AccountDealsAssignDialog({
  onClose,
  account,
  module = "Deals",
  mode = "assign",
}: AccountDealsAssignDialogProps) {
  const t = useUiTranslations();
  const ownerNames = useUserNames();
  const update = useUpdateRecord(module);
  const unlink = mode === "unlink";
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const apply = async (references: readonly ModuleRecordReference[]) => {
    setSaving(true);
    setFailed(false);
    try {
      for (const { id } of references) {
        await update.mutateAsync({
          id,
          input: {
            Account_Name: unlink
              ? null
              : { module: "Accounts", id: account.id, name: account.name },
          },
        });
      }
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  return (
    <SelectRecordDialog
      module={module}
      nameField={NAME_FIELD[module]}
      selection="multiple"
      title={t(unlink ? "crm.accounts.editContacts.title" : TITLE[module])}
      doneLabel={t(unlink ? "crm.accounts.editContacts.remove" : "records.chrome.assign")}
      ownerNames={ownerNames}
      baseFilters={{
        field: "Account_Name",
        comparator: unlink ? "equal" : "not_equal",
        value: account.id,
      }}
      allowCreate={!unlink}
      isSubmitting={saving}
      onDone={(references) => void apply(references)}
      onCancel={() => {
        if (!saving) onClose();
      }}
      beforeSearch={
        unlink || failed ? (
          <div className="pb-3">
            {unlink ? (
              <p className="text-md text-text-muted">{t("crm.accounts.editContacts.hint")}</p>
            ) : null}
            {failed ? (
              <FormErrorBanner>
                {t(unlink ? "crm.accounts.editContacts.removeError" : FAILED[module])}
              </FormErrorBanner>
            ) : null}
          </div>
        ) : undefined
      }
    />
  );
}
