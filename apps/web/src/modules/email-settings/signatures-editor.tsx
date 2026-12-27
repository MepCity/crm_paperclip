"use client";

import type { MailSignature } from "@crm/core";
import { sanitizeNoteHtml } from "@crm/core/records/note-html";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { NoteColorPicker } from "@/components/records/notes/note-color-picker";
import { NoteFormatToolbar } from "@/components/records/notes/note-format-toolbar";
import { NoteLinkPopover } from "@/components/records/notes/note-link-popover";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import {
  EMAIL_BODY_CLASS,
  RichTextEditor,
  type RichTextEditorHandle,
} from "@/modules/emails/rich-text-editor";

type Draft = Omit<MailSignature, "id"> & { id?: string };

export interface SignatureActions {
  save(signature: Draft): Promise<ActionState>;
  remove(id: string): Promise<ActionState>;
}

/** The signed-in person's signatures: a list, and the editor of the one being written. */
export function SignaturesEditor({
  signatures,
  actions,
}: {
  signatures: readonly MailSignature[];
  actions: SignatureActions;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<MailSignature | null>(null);

  if (draft)
    return (
      <SignatureForm
        initial={draft}
        onSave={actions.save}
        onClose={(saved) => {
          setDraft(null);
          if (saved) router.refresh();
        }}
      />
    );
  return (
    <div className="flex flex-col items-start gap-3">
      {signatures.length ? (
        <ul
          aria-label={t("settings.signatures.title")}
          className="w-full max-w-3xl divide-y divide-border rounded-md border border-border"
        >
          {signatures.map((signature) => (
            <li key={signature.id} className="flex items-start gap-4 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {signature.name}
                  {signature.isDefault ? (
                    <span className="ml-2 rounded bg-primary-subtle px-2 py-0.5 text-xs font-normal">
                      {t("settings.signatures.default")}
                    </span>
                  ) : null}
                </p>
                <div
                  data-written
                  className={`mt-1 max-h-24 overflow-hidden text-text-muted ${EMAIL_BODY_CLASS}`}
                  // biome-ignore lint/security/noDangerouslySetInnerHtml: cleaned by the shared allowlist.
                  dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(signature.bodyHtml) }}
                />
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("settings.signatures.edit", { name: signature.name })}
                onPress={() => setDraft(signature)}
              >
                {t("common.actions.edit")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("settings.signatures.remove", { name: signature.name })}
                onPress={() => setDeleting(signature)}
              >
                {t("common.actions.delete")}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-muted">{t("settings.signatures.none")}</p>
      )}
      <Button
        variant="ghost"
        size="compact"
        className="bg-transparent! font-semibold! text-primary! data-hovered:underline"
        onPress={() => setDraft({ name: "", bodyHtml: "", isDefault: signatures.length === 0 })}
      >
        {t("modules.emailSettings.newSignature")}
      </Button>
      <p className="text-sm text-text-muted">{t("settings.signatures.help")}</p>
      {deleting ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t("settings.signatures.remove", { name: deleting.name })}
          message={t("settings.signatures.removeMessage")}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          onConfirm={async () => {
            const result = await actions.remove(deleting.id);
            if (result.status === "error") throw new Error(result.message);
            setDeleting(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function SignatureForm({
  initial,
  onSave,
  onClose,
}: {
  initial: Draft;
  onSave: SignatureActions["save"];
  onClose: (saved: boolean) => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    fields: Record<string, string[] | undefined>;
  } | null>(null);
  const editor = useRef<RichTextEditorHandle>(null);
  const [changed] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const set = (part: Partial<Draft>) => {
    setFailure(null);
    setDraft((current) => ({ ...current, ...part }));
  };

  async function save() {
    setPending(true);
    const result = await onSave(draft).catch(() => null);
    setPending(false);
    if (result?.status === "success") {
      await unsaved.settle();
      return onClose(true);
    }
    setFailure({
      message: result?.status === "error" ? result.message : t("settings.saveError"),
      fields: (result?.status === "error" && result.fieldErrors) || {},
    });
  }

  return (
    <form
      aria-label={t("modules.observedFlows.newEmailSignature")}
      className="flex w-full max-w-3xl flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {unsaved.dialog}
      <TextField
        label={t("modules.observedFlows.signatureName")}
        value={draft.name}
        maxLength={100}
        validationBehavior="aria"
        isInvalid={Boolean(failure?.fields.name)}
        errorMessage={failure?.fields.name?.[0]}
        onChange={(name) => set({ name })}
      />
      <div className="rounded-md border border-border">
        <div className="border-b border-border p-1">
          <NoteFormatToolbar
            colorPicker={NoteColorPicker}
            linkPopover={NoteLinkPopover}
            onCommand={(command, value, text) => editor.current?.command(command, value, text)}
          />
        </div>
        <RichTextEditor
          ref={editor}
          label={t("modules.observedFlows.signatureBody")}
          initial={draft.bodyHtml}
          isDisabled={pending}
          onChange={(bodyHtml) => set({ bodyHtml })}
          className="min-h-32 overflow-auto p-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        />
      </div>
      {failure?.fields.bodyHtml ? (
        <p className="text-sm text-danger">{failure.fields.bodyHtml[0]}</p>
      ) : null}
      <Checkbox
        label={t("settings.signatures.useByDefault")}
        isSelected={draft.isDefault}
        onChange={(isDefault) => set({ isDefault })}
      />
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
