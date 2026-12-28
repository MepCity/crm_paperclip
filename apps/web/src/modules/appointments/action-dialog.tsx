"use client";

import { type ReactNode, useId, useRef, useState } from "react";
import {
  formSaveBannerMessage,
  formSaveFieldErrors,
} from "@/components/records/form/form-save-error";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";

/**
 * One change of a service or appointment, with what it needs to know. The window closes once the
 * change is stored; a refusal stays on screen, under its field where the window shows that field.
 */
export function ActionDialog({
  title,
  submitLabel,
  cancelLabel,
  danger,
  disabled,
  fields,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submitLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Fields drawn by `children`, by API name. */
  fields: readonly string[];
  onSubmit: () => Promise<unknown>;
  onClose: () => void;
  children: (errors: Readonly<Record<string, string>>, busy: boolean) => ReactNode;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);

  const submit = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setErrors({});
    setBanner(null);
    try {
      await onSubmit();
      onClose();
    } catch (error) {
      const byField = formSaveFieldErrors(error) ?? {};
      setErrors(byField);
      const elsewhere = Object.entries(byField).flatMap(([name, message]) =>
        fields.includes(name) ? [] : [message],
      );
      setBanner(
        formSaveBannerMessage(error, t("records.form.sessionExpired")) ??
          (elsewhere.join(" ") || null),
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (!open && !running.current) onClose();
      }}
    >
      <form
        noValidate
        className="record-form-dialog flex max-h-dvh flex-col gap-4 overflow-y-auto px-8 py-6"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void submit();
        }}
      >
        <h2 id={titleId} className="text-xl font-bold text-text-strong">
          {title}
        </h2>
        {banner ? (
          <p role="alert" className="text-md text-danger">
            {banner}
          </p>
        ) : null}
        <div className="flex max-w-[480px] flex-col gap-4">{children(errors, busy)}</div>
        <div className="flex justify-end gap-3 max-md:flex-wrap">
          <Button variant="secondary" size="record" isDisabled={busy} onPress={onClose}>
            {cancelLabel ?? t("common.actions.cancel")}
          </Button>
          <Button
            type="submit"
            variant={danger ? "danger" : "primary"}
            size="record"
            isDisabled={disabled}
            isPending={busy}
          >
            {submitLabel}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
