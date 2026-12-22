"use client";

import { Suspense, useState } from "react";
import { FormErrorBanner } from "@/components/records/form/form-error-banner";
import { SelectRecordDialog } from "@/components/records/form/select-record-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUpdateRecord, useUserNames } from "@/lib/api/client/hooks";

export interface AccountContactsAssignDialogProps {
  account: { id: string; name: string };
  onClose: () => void;
  /** Called after the chosen contacts point to the account, so its cards refresh. */
  onAssigned?: () => void;
}

/**
 * Assign on the account's Contacts card: the shared record picker chooses existing contacts and
 * each one gets this account as its Account Name (A1-21).
 */
export function AccountContactsAssignDialog({
  account,
  onClose,
  onAssigned,
}: AccountContactsAssignDialogProps) {
  const t = useUiTranslations();
  const ownerNames = useUserNames();
  const update = useUpdateRecord("Contacts");
  const [failed, setFailed] = useState(false);

  const assign = async (ids: readonly string[]) => {
    setFailed(false);
    try {
      for (const id of ids)
        await update.mutateAsync({
          id,
          input: { Account_Name: { module: "Accounts", id: account.id, name: account.name } },
        });
      onAssigned?.();
      onClose();
    } catch {
      setFailed(true);
    }
  };

  return (
    <Suspense>
      <SelectRecordDialog
        module="Contacts"
        selection="multiple"
        title={t("crm.accounts.assignContacts.title")}
        doneLabel={t("records.chrome.assign")}
        ownerNames={ownerNames}
        isSubmitting={update.isPending}
        onDone={(references) => void assign(references.map(({ id }) => id))}
        onCancel={() => {
          if (!update.isPending) onClose();
        }}
        beforeSearch={
          failed ? (
            <FormErrorBanner>{t("crm.accounts.assignContacts.assignError")}</FormErrorBanner>
          ) : undefined
        }
      />
    </Suspense>
  );
}
