"use client";

import { type ReactNode, useState } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";

type Failure = Extract<ActionState, { status: "error" }>;

/** One entry of the working hours or holidays while it is being written. */
export function EntryForm<T extends object>({
  label,
  initial,
  check,
  onSave,
  onClose,
  children,
}: {
  label: string;
  initial: T;
  /** What is wrong before anything is sent; null when nothing is. */
  check?: (draft: T) => string | null;
  onSave: (draft: T) => Promise<ActionState>;
  onClose: (saved: boolean) => void;
  children: (form: {
    draft: T;
    set: (part: Partial<T>) => void;
    error: (field: keyof T & string) => string | undefined;
  }) => ReactNode;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [changed] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  return (
    <form
      aria-label={label}
      className="flex w-full max-w-xl flex-col gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const refused = check?.(draft);
        if (refused) return setFailure({ status: "error", message: refused });
        setPending(true);
        const result = await onSave(draft).catch(() => null);
        setPending(false);
        if (result?.status === "success") {
          await unsaved.settle();
          return onClose(true);
        }
        setFailure(
          result?.status === "error"
            ? result
            : { status: "error", message: t("settings.saveError") },
        );
      }}
    >
      {unsaved.dialog}
      {children({
        draft,
        set: (part) => {
          setFailure(null);
          setDraft((current) => ({ ...current, ...part }));
        },
        error: (field) => failure?.fieldErrors?.[field]?.[0],
      })}
      {failure ? (
        <p role="alert" className="text-sm text-danger">
          {failure.message}
        </p>
      ) : null}
      <div className="flex gap-3">
        <Button type="submit" isPending={pending}>
          {t("common.actions.save")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={pending}
          onPress={() => leaveOpenForms(() => onClose(false))}
        >
          {t("common.actions.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Asks before something is deleted; it stays open with the reason when that failed. */
export function DeleteDialog({
  title,
  message,
  onDelete,
  onClose,
}: {
  title: string;
  message: string;
  onDelete: () => Promise<ActionState>;
  onClose: (deleted: boolean) => void;
}) {
  const t = useUiTranslations();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => !open && onClose(false)}
      title={title}
      message={message}
      confirmLabel={t("common.actions.delete")}
      cancelLabel={t("common.actions.cancel")}
      tone="danger"
      onConfirm={async () => {
        const result = await onDelete();
        if (result.status === "error") throw new Error(result.message);
        onClose(true);
      }}
    />
  );
}
