"use client";

import { isAppError, type ValidationError } from "@crm/core/errors";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/records/views/custom-view-dialog.css";

/** The server's reason in the reader's language, or a plain "could not be saved". */
export function useFailureText(): (failure: unknown) => string {
  const t = useUiTranslations();
  return (failure) => {
    if (!isAppError(failure)) return t("modules.workqueue.queues.errors.save");
    const reasons = Object.values((failure as ValidationError).fieldErrors ?? {}).flat();
    return reasons.join(" ") || failure.message || t("modules.workqueue.queues.errors.save");
  };
}

/** Runs one save at a time and keeps what went wrong for the window to show. */
export function useSaving() {
  const failureText = useFailureText();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    pending,
    error,
    setError,
    async run(work: () => Promise<void>) {
      setPending(true);
      setError(null);
      try {
        await work();
      } catch (failure) {
        setError(failureText(failure));
      } finally {
        setPending(false);
      }
    },
  };
}

/** The frame shared by the windows of the work queue. */
export function QueueWindow({
  title,
  error,
  onClose,
  footer,
  children,
}: {
  title: string;
  error?: string | null;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby={titleId}
      panelClassName="custom-view-panel"
    >
      <div className="custom-view-content">
        <header className="custom-view-header">
          <h2 id={titleId} className="text-xl font-semibold">
            {title}
          </h2>
          <Button
            variant="ghost"
            size="listIcon"
            aria-label={t("common.customViews.closeModal")}
            onPress={onClose}
          >
            <Icons.close aria-hidden className="h-4 w-4" />
          </Button>
        </header>
        <div className="custom-view-body">
          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
            >
              {error}
            </div>
          ) : null}
          {children}
        </div>
        {footer ? <footer className="custom-view-footer justify-end gap-2">{footer}</footer> : null}
      </div>
    </TopAlignedModal>
  );
}

export function SaveButtons({
  pending,
  disabled = false,
  label,
  onCancel,
  onSave,
}: {
  pending: boolean;
  /** Nothing to save yet. */
  disabled?: boolean;
  /** "Save" when absent. */
  label?: string;
  onCancel: () => void;
  onSave: () => void;
}) {
  const t = useUiTranslations();
  return (
    <>
      <Button variant="secondary" isDisabled={pending} onPress={onCancel}>
        {t("common.actions.cancel")}
      </Button>
      <Button isPending={pending} isDisabled={pending || disabled} onPress={onSave}>
        {label ?? t("common.actions.save")}
      </Button>
    </>
  );
}

/** Move up, move down, edit and delete buttons of one row of a window. */
export function RowActions({
  name,
  first,
  last,
  onMove,
  onEdit,
  onDelete,
}: {
  name: string;
  first: boolean;
  last: boolean;
  onMove?: (by: -1 | 1) => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const t = useUiTranslations();
  return (
    <span className="ml-auto flex shrink-0">
      {onMove ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            isDisabled={first}
            aria-label={t("modules.workqueue.queues.moveUp", { name })}
            onPress={() => onMove(-1)}
          >
            <Icons.chevronUp aria-hidden className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            isDisabled={last}
            aria-label={t("modules.workqueue.queues.moveDown", { name })}
            onPress={() => onMove(1)}
          >
            <Icons.chevronDown aria-hidden className="size-4" />
          </Button>
        </>
      ) : null}
      {onEdit ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("modules.workqueue.queues.edit", { name })}
          onPress={onEdit}
        >
          <Icons.fieldEdit aria-hidden className="size-4" />
        </Button>
      ) : null}
      {onDelete ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("modules.workqueue.queues.delete", { name })}
          onPress={onDelete}
        >
          <Icons.close aria-hidden className="size-4" />
        </Button>
      ) : null}
    </span>
  );
}
