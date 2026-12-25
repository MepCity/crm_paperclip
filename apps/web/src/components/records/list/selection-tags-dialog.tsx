"use client";

import { foldCase } from "@crm/core/text";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import {
  type RecordTagResult,
  readTagCatalogueAction,
  removeRecordTagsAction,
  saveRecordTagsAction,
} from "@/app/crm/[orgSlug]/tags/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TagEntry } from "@/components/ui/tag-entry";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";

export interface SelectionTagsDialogProps {
  orgSlug: string;
  module: string;
  recordIds: readonly string[];
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

const failureOf = (result: RecordTagResult) =>
  result.status === "error"
    ? Object.values(result.fieldErrors ?? {})
        .flat()
        .join(" ") || result.message
    : null;

/** Window around one change of the tags of every selected record. */
function TagsDialog({
  title,
  recordIds,
  onOpenChange,
  onSuccess,
  write,
  done,
  footer,
  confirmLabel,
  isRemoval = false,
  children,
}: Omit<SelectionTagsDialogProps, "orgSlug" | "module"> & {
  title: string;
  /** What one record gets, or the reason why nothing can be written yet. */
  write: () => string | ((recordId: string) => Promise<RecordTagResult>);
  /** Said when every record is written. */
  done: string;
  /** Stands before the buttons. */
  footer?: string;
  confirmLabel?: string;
  isRemoval?: boolean;
  children: (busy: boolean) => ReactNode;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const warningTextId = useId();
  const okRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    if (warning === null) return;
    const frame = requestAnimationFrame(() => okRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [warning]);

  function closeWarning() {
    setWarning(null);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target?.isConnected) {
      requestAnimationFrame(() => target.focus());
    }
  }

  async function submit() {
    if (busy || warning !== null) return;
    const change = write();
    if (typeof change === "string") {
      setError(null);
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setWarning(change);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      for (const id of recordIds) {
        const failure = failureOf(await change(id));
        if (failure !== null) {
          setError(failure);
          return;
        }
      }
      onOpenChange(false);
      toast({ variant: "success", title: done });
      onSuccess();
    } catch {
      setError(t("recordUi.tags.updateFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ModalOverlay
        isOpen
        onOpenChange={(open) => {
          if (!open && !busy && warning === null) onOpenChange(false);
        }}
        isKeyboardDismissDisabled={busy || warning !== null}
        className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
      >
        <Modal className="w-(--size-dialog-width) max-w-full rounded-(--radius-create-menu) bg-surface p-6 shadow-lg outline-none">
          <AriaDialog aria-labelledby={titleId} className="outline-none" data-selection-tags-dialog>
            <Heading slot="title" id={titleId} className="mb-4 text-2xl font-bold text-text-strong">
              {title}
            </Heading>
            {children(busy)}
            {error ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="mt-5 flex items-center justify-end gap-3">
              {footer ? <p className="me-auto text-sm text-text-muted">{footer}</p> : null}
              <Button
                variant="secondary"
                size="sm"
                isDisabled={busy}
                onPress={() => onOpenChange(false)}
              >
                {t("common.actions.cancel")}
              </Button>
              <Button
                size="sm"
                variant={isRemoval ? "danger" : "primary"}
                isDisabled={busy}
                isPending={busy}
                onPress={() => void submit()}
              >
                {confirmLabel ?? t("common.actions.save")}
              </Button>
            </div>
          </AriaDialog>
        </Modal>
      </ModalOverlay>
      <ModalOverlay
        isOpen={warning !== null}
        isDismissable
        onOpenChange={(open) => {
          if (!open) closeWarning();
        }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
      >
        <Modal className="w-(--size-dialog-width) max-w-full rounded-(--radius-create-menu) bg-surface p-6 shadow-lg outline-none">
          <AriaDialog
            role="alertdialog"
            aria-labelledby={warningTextId}
            className="outline-none"
            data-selection-tags-warning
          >
            <p id={warningTextId} className="mb-5 text-md text-text">
              {warning}
            </p>
            <div className="flex justify-end">
              <Button ref={okRef} size="sm" onPress={closeWarning}>
                {t("recordUi.tags.gotIt")}
              </Button>
            </div>
          </AriaDialog>
        </Modal>
      </ModalOverlay>
    </>
  );
}

type NamedTag = { id: string; name: string };
const sameName = (a: string, b: string) => foldCase(a.trim()) === foldCase(b.trim());

/** One box with the chosen tags and the place to type or pick the next one. */
function TagBox({
  chosen,
  onChange,
  input,
  onInput,
  suggestions,
  onlyKnown = false,
  disabled,
}: {
  chosen: readonly string[];
  onChange: (names: readonly string[]) => void;
  input: string;
  onInput: (text: string) => void;
  suggestions: readonly NamedTag[];
  /** Takes only tags of the suggestions. */
  onlyKnown?: boolean;
  disabled: boolean;
}) {
  const t = useUiTranslations();
  const open = suggestions.filter(({ name }) => !chosen.some((other) => sameName(other, name)));
  function add(typed: string) {
    const known = suggestions.find(({ name }) => sameName(name, typed));
    const name = known?.name ?? (onlyKnown ? "" : typed.trim().normalize("NFC"));
    if (name && !chosen.some((other) => sameName(other, name))) onChange([...chosen, name]);
    if (name) onInput("");
  }
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-1 rounded-md border border-border bg-surface px-3 py-1 focus-within:border-primary focus-within:ring-1 focus-within:ring-focus-ring">
      {chosen.map((name) => (
        <span key={name} className="inline-flex items-center gap-1 rounded bg-bg px-2 text-sm">
          {name}
          <Button
            variant="ghost"
            size="compact"
            aria-label={t("recordUi.tags.removePending", { name })}
            isDisabled={disabled}
            onPress={() => onChange(chosen.filter((other) => other !== name))}
          >
            ×
          </Button>
        </span>
      ))}
      <TagEntry
        bare
        offerAll={onlyKnown}
        {...(onlyKnown ? {} : { newLabel: (name: string) => t("recordUi.tags.newTag", { name }) })}
        value={input}
        onChange={onInput}
        onAdd={add}
        suggestions={open}
        disabled={disabled}
      />
    </div>
  );
}

/** Adds the typed tags to every selected record, or puts them in the place of what they carry. */
export function SelectionTagsDialog({ orgSlug, module, ...frame }: SelectionTagsDialogProps) {
  const t = useUiTranslations();
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<readonly string[]>([]);
  const [overwrite, setOverwrite] = useState(false);
  const [known, setKnown] = useState<readonly NamedTag[]>([]);

  useEffect(() => {
    let active = true;
    // Without the list a name can still be typed.
    readTagCatalogueAction(orgSlug, module)
      .then((answer) => {
        if (active && answer?.status === "success") setKnown(answer.tags);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [orgSlug, module]);

  return (
    <TagsDialog
      {...frame}
      title={t("records.actions.addTags")}
      done={t("recordUi.tags.added")}
      footer={t("recordUi.tags.separate")}
      write={() => {
        const names = [...pending, ...(input.trim() ? [input.trim()] : [])];
        return names.length
          ? (id) => saveRecordTagsAction(orgSlug, module, id, names, overwrite)
          : t("recordUi.tags.enterOne");
      }}
    >
      {(busy) => (
        <div className="space-y-3">
          <TagBox
            chosen={pending}
            onChange={setPending}
            input={input}
            onInput={setInput}
            suggestions={known}
            disabled={busy}
          />
          <Checkbox
            label={t("recordUi.tags.overwrite")}
            isSelected={overwrite}
            isDisabled={busy}
            onChange={setOverwrite}
          />
        </div>
      )}
    </TagsDialog>
  );
}

/** Takes the chosen tags off every selected record. */
export function RemoveTagsDialog({
  orgSlug,
  module,
  tags,
  ...frame
}: SelectionTagsDialogProps & { tags: readonly NamedTag[] }) {
  const t = useUiTranslations();
  const [input, setInput] = useState("");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  return (
    <TagsDialog
      {...frame}
      title={t("records.actions.removeTags")}
      done={t("recordUi.tags.removed")}
      confirmLabel={t("recordUi.tags.removeConfirm")}
      isRemoval
      write={() => {
        const ids = tags.flatMap(({ id, name }) =>
          [...chosen, input].some((other) => sameName(other, name)) ? [id] : [],
        );
        return ids.length
          ? (id) => removeRecordTagsAction(orgSlug, module, id, ids)
          : t("recordUi.tags.chooseOne");
      }}
    >
      {(busy) => (
        <div className="space-y-3">
          <TagBox
            onlyKnown
            chosen={chosen}
            onChange={setChosen}
            input={input}
            onInput={setInput}
            suggestions={tags}
            disabled={busy}
          />
          <p className="text-md text-text">{t("recordUi.tags.removeText")}</p>
        </div>
      )}
    </TagsDialog>
  );
}
