"use client";

import { type ReactNode, useId, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import {
  type RecordTagResult,
  removeRecordTagsAction,
  saveRecordTagsAction,
} from "@/app/crm/[orgSlug]/tags/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TagEntry } from "@/components/ui/tag-entry";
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
  children,
}: Omit<SelectionTagsDialogProps, "orgSlug" | "module"> & {
  title: string;
  /** What one record gets, or the reason why nothing can be written yet. */
  write: () => string | ((recordId: string) => Promise<RecordTagResult>);
  children: (busy: boolean) => ReactNode;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (busy) return;
    const change = write();
    setError(typeof change === "string" ? change : null);
    if (typeof change === "string") return;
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
      onSuccess();
    } catch {
      setError(t("recordUi.tags.updateFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalOverlay
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy) onOpenChange(false);
      }}
      isKeyboardDismissDisabled={busy}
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
          <div className="mt-5 flex justify-end gap-3">
            <Button
              variant="secondary"
              size="sm"
              isDisabled={busy}
              onPress={() => onOpenChange(false)}
            >
              {t("common.actions.cancel")}
            </Button>
            <Button size="sm" isDisabled={busy} isPending={busy} onPress={() => void submit()}>
              {t("common.actions.save")}
            </Button>
          </div>
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}

/** Adds the typed tags to every selected record, or puts them in the place of what they carry. */
export function SelectionTagsDialog({ orgSlug, module, ...frame }: SelectionTagsDialogProps) {
  const t = useUiTranslations();
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<string[]>([]);
  const [overwrite, setOverwrite] = useState(false);

  function add(name: string) {
    const value = name.trim().normalize("NFC");
    if (value && !pending.some((item) => item.toLowerCase() === value.toLowerCase()))
      setPending([...pending, value]);
    setInput("");
  }

  return (
    <TagsDialog
      {...frame}
      title={t("records.actions.addTags")}
      write={() => {
        const names = [...pending, ...(input.trim() ? [input.trim()] : [])];
        return names.length
          ? (id) => saveRecordTagsAction(orgSlug, module, id, names, overwrite)
          : t("recordUi.tags.enterOne");
      }}
    >
      {(busy) => (
        <>
          {pending.length ? (
            <div className="mb-2 flex flex-wrap gap-1">
              {pending.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1 rounded bg-bg px-2 py-1 text-sm"
                >
                  {name}
                  <Button
                    variant="ghost"
                    size="compact"
                    aria-label={t("recordUi.tags.removePending", { name })}
                    isDisabled={busy}
                    onPress={() => setPending(pending.filter((item) => item !== name))}
                  >
                    ×
                  </Button>
                </span>
              ))}
            </div>
          ) : null}
          <TagEntry
            value={input}
            onChange={setInput}
            onAdd={add}
            suggestions={[]}
            disabled={busy}
          />
          <p className="mt-1 mb-3 text-sm text-text-muted">{t("recordUi.tags.separate")}</p>
          <Checkbox
            label={t("recordUi.tags.overwrite")}
            isSelected={overwrite}
            isDisabled={busy}
            onChange={setOverwrite}
          />
        </>
      )}
    </TagsDialog>
  );
}

/** Takes the ticked tags off every selected record. */
export function RemoveTagsDialog({
  orgSlug,
  module,
  tags,
  ...frame
}: SelectionTagsDialogProps & { tags: readonly { id: string; name: string }[] }) {
  const t = useUiTranslations();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  return (
    <TagsDialog
      {...frame}
      title={t("records.actions.removeTags")}
      write={() =>
        chosen.length
          ? (id) => removeRecordTagsAction(orgSlug, module, id, chosen)
          : t("recordUi.tags.chooseOne")
      }
    >
      {(busy) => (
        <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
          {tags.map(({ id, name }) => (
            <li key={id}>
              <Checkbox
                label={name}
                isSelected={chosen.includes(id)}
                isDisabled={busy}
                onChange={(on) =>
                  setChosen(on ? [...chosen, id] : chosen.filter((other) => other !== id))
                }
              />
            </li>
          ))}
        </ul>
      )}
    </TagsDialog>
  );
}
