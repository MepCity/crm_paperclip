"use client";

import { isAppError, ValidationError } from "@crm/core/errors";
import type { FieldDefinition, ModuleApiName, RecordId } from "@crm/core/records";
import { useEffect, useId, useRef, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { FieldInput, type OwnerOption } from "@/components/records/form/field-input";
import { OwnerThresholdNotice } from "@/components/records/form/owner-threshold-notice";
import {
  SelectUserDialog,
  type SelectUserRecord,
} from "@/components/records/form/select-user-dialog";
import { Button } from "@/components/ui/button";
import { claimOpeningFocus } from "@/components/ui/opening-focus";
import { useUiTranslations } from "@/i18n/client-provider";
import { useChangeOwner } from "@/lib/api/client/hooks";
import "./change-owner-dialog.css";

export interface ChangeOwnerDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  module: ModuleApiName;
  recordIds: readonly RecordId[];
  ownerField: FieldDefinition;
  users: readonly OwnerOption[];
  /** Asks what becomes of the deal teams. */
  asksForTeam?: boolean;
  /** Chosen when the window opens. */
  initialOwnerId?: string;
  onSuccess: () => void;
}

function toSelectUserRecords(users: readonly OwnerOption[]): SelectUserRecord[] {
  return users.map((user) => ({
    id: user.id,
    name: user.name,
    email: user.email,
  }));
}

export function ChangeOwnerDialog({
  isOpen,
  onOpenChange,
  module,
  recordIds,
  ownerField,
  users,
  asksForTeam = false,
  initialOwnerId,
  onSuccess,
}: ChangeOwnerDialogProps) {
  const t = useUiTranslations();
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [ownerId, setOwnerId] = useState<string | null>(initialOwnerId ?? null);
  const [removeTeam, setRemoveTeam] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const changeOwner = useChangeOwner(module);

  useEffect(() => {
    if (!isOpen) return;
    setOwnerId(initialOwnerId ?? null);
    setRemoveTeam(false);
    setPickerOpen(false);
    setFieldError(null);
    setGeneralError(null);
    const frame = requestAnimationFrame(() => claimOpeningFocus(cancelRef.current));
    return () => cancelAnimationFrame(frame);
  }, [isOpen, initialOwnerId]);

  const busy = changeOwner.isPending;
  const keyboardLocked = busy;

  function close() {
    if (busy) return;
    onOpenChange(false);
  }

  async function submit() {
    if (!ownerId || busy) return;
    setFieldError(null);
    setGeneralError(null);
    try {
      await changeOwner.mutateAsync({
        ids: recordIds,
        ownerId,
        ...(asksForTeam && removeTeam ? { removeTeam } : {}),
      });
      onOpenChange(false);
      onSuccess();
    } catch (error) {
      if (error instanceof ValidationError) {
        const ownerMessages = error.fieldErrors[ownerField.apiName];
        if (ownerMessages?.length) {
          setFieldError(ownerMessages.join(" "));
          return;
        }
        const first = Object.values(error.fieldErrors).flat()[0];
        setGeneralError(first ?? error.message);
        return;
      }
      setGeneralError(
        isAppError(error)
          ? error.message
          : error instanceof Error
            ? error.message
            : t("recordUi.list.changeOwnerFailed"),
      );
    }
  }

  return (
    <>
      <ModalOverlay
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        isKeyboardDismissDisabled={keyboardLocked}
        className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
      >
        <Modal
          className={[
            "w-(--size-dialog-width) max-w-full outline-none",
            "rounded-(--radius-create-menu) bg-surface shadow-lg",
            "pt-(--size-confirm-dialog-padding-block-start)",
            "px-(--size-confirm-dialog-padding-inline)",
            "pb-(--size-confirm-dialog-padding-block-end)",
          ].join(" ")}
        >
          <AriaDialog aria-labelledby={titleId} className="outline-none" data-change-owner-dialog>
            <Heading
              slot="title"
              id={titleId}
              className="mb-(--size-confirm-dialog-title-gap) text-2xl font-bold text-text-strong"
            >
              {t("records.actions.changeOwner")}
            </Heading>
            <div className="mb-(--size-confirm-dialog-message-actions-gap)">
              <FieldInput
                field={ownerField}
                value={ownerId}
                onChange={(next) => {
                  setOwnerId(typeof next === "string" ? next : null);
                  setFieldError(null);
                }}
                errorMessage={fieldError ?? undefined}
                users={users}
                hideLabel={false}
                disabled={busy}
                onOpenPicker={() => setPickerOpen(true)}
                pickerLabel={t("records.list.openOwnerPicker")}
                searchLabel={t("records.list.searchUsers")}
              />
              <OwnerThresholdNotice
                module={module}
                ownerId={ownerId}
                recordId={recordIds.length === 1 ? recordIds[0] : undefined}
                count={recordIds.length}
                users={users}
              />
              {asksForTeam && (
                <fieldset className="mt-4 space-y-2" disabled={busy}>
                  <legend className="text-md font-semibold text-text-strong">
                    {t("dealTeams.owner.question")}
                  </legend>
                  {([false, true] as const).map((option) => (
                    <label key={String(option)} className="flex items-center gap-2 text-md">
                      <input
                        type="radio"
                        name="deal-team"
                        checked={removeTeam === option}
                        onChange={() => setRemoveTeam(option)}
                      />
                      {t(option ? "dealTeams.owner.remove" : "dealTeams.owner.keep")}
                    </label>
                  ))}
                  <p className="text-sm text-text-muted">{t("dealTeams.owner.hint")}</p>
                </fieldset>
              )}
            </div>
            {generalError ? (
              <p className="mb-3 text-sm text-danger" role="alert">
                {generalError}
              </p>
            ) : null}
            <div className="flex justify-end gap-(--size-confirm-dialog-actions-gap)">
              <Button
                ref={cancelRef}
                variant="secondary"
                size="record"
                className="change-owner-action-button"
                isDisabled={busy}
                onPress={close}
              >
                {t("common.actions.cancel")}
              </Button>
              <Button
                variant="primary"
                size="record"
                className="change-owner-action-button"
                isDisabled={!ownerId || busy}
                isPending={busy}
                onPress={() => void submit()}
              >
                {t("records.actions.changeOwner")}
              </Button>
            </div>
          </AriaDialog>
        </Modal>
      </ModalOverlay>
      {pickerOpen ? (
        <SelectUserDialog
          title={t("records.dialogs.selectUser")}
          searchLabel={t("records.list.searchUsers")}
          searchPlaceholder={t("records.list.searchUsers")}
          selectedUserLabel={t("work.selectUser.selected")}
          selectColumnLabel={t("work.selectUser.select")}
          columnUserName={t("recordUi.list.userName")}
          columnAvatarLabel={t("work.selectUser.avatar")}
          columnRole={t("work.selectUser.role")}
          columnEmail={t("work.selectUser.email")}
          columnProfile={t("work.selectUser.profile")}
          cancelLabel={t("common.actions.cancel")}
          doneLabel={t("work.selectUser.done")}
          users={toSelectUserRecords(users)}
          selectedId={ownerId ?? ""}
          onCancel={() => setPickerOpen(false)}
          onDone={(id) => {
            setOwnerId(id);
            setPickerOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
