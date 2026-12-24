"use client";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";

export interface UnsavedChangesDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onLeave: () => void;
  /** The words of a settings page, whose question is about the changes and not the page. */
  wording?: "leave" | "discard";
}

export function UnsavedChangesDialog({
  isOpen,
  onOpenChange,
  onLeave,
  wording = "leave",
}: UnsavedChangesDialogProps) {
  const t = useUiTranslations();
  const discards = wording === "discard";
  return (
    <ConfirmDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={t(discards ? "records.form.discardTitle" : "records.form.unsavedTitle")}
      message={t(discards ? "records.form.discardMessage" : "records.form.unsavedMessage")}
      cancelLabel={t(discards ? "records.form.discardNo" : "records.form.unsavedStay")}
      confirmLabel={t(discards ? "records.form.discardYes" : "records.form.unsavedLeave")}
      onConfirm={onLeave}
      cancelVariant="unsavedDialogStay"
      confirmVariant="unsavedDialogLeave"
      cancelClassName="min-w-(--size-unsaved-dialog-stay-width)"
      confirmClassName="min-w-(--size-unsaved-dialog-leave-width)"
    />
  );
}
