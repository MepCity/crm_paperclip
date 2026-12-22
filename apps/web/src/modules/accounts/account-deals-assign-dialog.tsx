"use client";

import type { RecordData } from "@crm/core/records";
import { useId, useMemo, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordList, useUpdateRecord, useViews } from "@/lib/api/client/hooks";
import "@/components/records/detail/contact-hierarchy-modal.css";

export interface AccountDealsAssignDialogProps {
  isOpen: boolean;
  onClose: () => void;
  account: { id: string; name: string };
  /** Deals (default) or Contacts of the account. */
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

function assignTexts<M extends "Cases" | "Quotes" | "Invoices">(module: M) {
  const base = `crm.accounts.assign${module}` as const;
  return {
    assign: {
      heading: `${base}.title`,
      loading: `${base}.loading`,
      loadError: `${base}.loadError`,
      empty: `${base}.empty`,
      error: `${base}.assignError`,
      action: "records.chrome.assign",
    },
  } as const;
}
const TEXTS = {
  Deals: {
    assign: {
      heading: "crm.accounts.assignDeals.title",
      loading: "crm.accounts.assignDeals.loading",
      loadError: "crm.accounts.assignDeals.loadError",
      empty: "crm.accounts.assignDeals.empty",
      error: "crm.accounts.assignDeals.assignError",
      action: "records.chrome.assign",
    },
  },
  Cases: assignTexts("Cases"),
  Quotes: assignTexts("Quotes"),
  Invoices: assignTexts("Invoices"),
  Contacts: {
    assign: {
      heading: "crm.accounts.assignContacts.title",
      loading: "crm.accounts.assignContacts.loading",
      loadError: "crm.accounts.assignContacts.loadError",
      empty: "crm.accounts.assignContacts.empty",
      error: "crm.accounts.assignContacts.assignError",
      action: "records.chrome.assign",
    },
    unlink: {
      heading: "crm.accounts.editContacts.title",
      loading: "crm.accounts.editContacts.loading",
      loadError: "crm.accounts.editContacts.loadError",
      empty: "crm.accounts.editContacts.empty",
      error: "crm.accounts.editContacts.removeError",
      action: "crm.accounts.editContacts.remove",
    },
  },
} as const satisfies Record<
  string,
  Partial<Record<"assign" | "unlink", Record<string, MessageKey>>>
>;

function lookupId(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && "id" in value) {
    const id = (value as { id: unknown }).id;
    return typeof id === "string" ? id : null;
  }
  return null;
}

/**
 * Assign existing deals or contacts to this account, or remove contacts from it (layout not
 * verified against the reference).
 */
export function AccountDealsAssignDialog({
  isOpen,
  onClose,
  account,
  module = "Deals",
  mode = "assign",
}: AccountDealsAssignDialogProps) {
  const t = useUiTranslations();
  const texts =
    module === "Contacts" && mode === "unlink" ? TEXTS.Contacts.unlink : TEXTS[module].assign;
  const nameField = NAME_FIELD[module];
  const unlink = mode === "unlink";
  const titleId = useId();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const views = useViews(module, { enabled: isOpen });
  const viewId = views.data?.find((v) => v.isDefault)?.id ?? `all-${module.toLowerCase()}`;
  const list = useRecordList(
    module,
    {
      viewId,
      page: 1,
      perPage: 100,
      fields: [nameField, "Account_Name"],
      ...(unlink
        ? { filters: { field: "Account_Name", comparator: "equal" as const, value: account.id } }
        : {}),
    },
    { enabled: isOpen && !views.isLoading },
  );
  const update = useUpdateRecord(module);
  const candidates = useMemo<RecordData[]>(
    () =>
      (list.data?.records ?? []).filter(
        (r) => (lookupId(r.fields.Account_Name) === account.id) === unlink,
      ),
    [list.data, account.id, unlink],
  );

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const assign = async () => {
    setFailed(false);
    try {
      for (const id of selected) {
        await update.mutateAsync({
          id,
          input: {
            Account_Name: unlink
              ? null
              : { module: "Accounts", id: account.id, name: account.name },
          },
        });
      }
      setSelected(new Set());
      onClose();
    } catch {
      setFailed(true);
    }
  };

  return (
    <ModalOverlay
      isOpen={isOpen}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="contact-hierarchy-overlay fixed inset-0 z-50 outline-none"
    >
      <Modal className="contact-hierarchy-panel outline-none">
        <AriaDialog aria-labelledby={titleId} className="outline-none">
          <Heading slot="title" id={titleId} className="pb-3 text-lg font-bold text-text-strong">
            {t(texts.heading)}
          </Heading>
          {unlink ? (
            <p className="pb-3 text-md text-text-muted">{t("crm.accounts.editContacts.hint")}</p>
          ) : null}
          {list.isLoading ? (
            <div className="py-8 text-center text-md text-text-empty">{t(texts.loading)}</div>
          ) : list.isError ? (
            <div role="alert" className="py-8 text-center text-md text-text-empty">
              {t(texts.loadError)}
            </div>
          ) : candidates.length === 0 ? (
            <div className="py-8 text-center text-md text-text-empty">{t(texts.empty)}</div>
          ) : (
            <ul className="max-h-80 overflow-y-auto text-md">
              {candidates.map((deal) => (
                <li key={deal.id} className="py-1">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selected.has(deal.id)}
                      onChange={() => toggle(deal.id)}
                    />
                    <span>{String(deal.fields[nameField] ?? deal.id)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {failed ? (
            <p role="alert" className="pt-2 text-md text-danger">
              {t(texts.error)}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onPress={onClose}>
              {t("common.actions.cancel")}
            </Button>
            <Button isDisabled={selected.size === 0 || update.isPending} onPress={assign}>
              {t(texts.action)}
            </Button>
          </div>
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
