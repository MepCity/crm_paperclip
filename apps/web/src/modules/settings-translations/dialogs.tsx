"use client";

import { isAppError, ValidationError } from "@crm/core/errors";
import {
  EXPORT_SCOPES,
  type ExportScope,
  type TranslationImport,
  type TranslationLanguage,
} from "@crm/core/translations/model";
import { type ReactNode, useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { useUiTranslations } from "@/i18n/client-provider";
import { uploadFile } from "@/lib/api/client/upload";

export function SettingDialog({
  title,
  busy = false,
  onClose,
  children,
}: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <ModalOverlay
      isOpen
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="flex max-h-full w-full max-w-lg flex-col rounded-lg border border-border bg-surface shadow-lg outline-none">
        <Dialog className="flex min-h-0 flex-col gap-4 overflow-y-auto p-6 outline-none">
          <Heading slot="title" className="text-lg font-semibold text-text">
            {title}
          </Heading>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function AddLanguageDialog({
  languages,
  onAdd,
  onClose,
}: {
  languages: readonly { id: TranslationLanguage; name: string }[];
  onAdd: (language: TranslationLanguage, thenExport: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [language, setLanguage] = useState(languages[0]?.id);
  const [busy, setBusy] = useState(false);
  const add = async (thenExport: boolean) => {
    if (!language) return;
    setBusy(true);
    await onAdd(language, thenExport);
    setBusy(false);
  };
  return (
    <SettingDialog title={t("settings.translations.add")} busy={busy} onClose={onClose}>
      <RadioGroup
        label={t("settings.translations.language")}
        value={language}
        onChange={(value) => setLanguage(value as TranslationLanguage)}
        options={languages.map(({ id, name }) => ({ value: id, label: name }))}
      />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" isDisabled={busy} onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button variant="secondary" isDisabled={busy} onPress={() => void add(true)}>
          {t("settings.translations.addExport")}
        </Button>
        <Button isDisabled={busy} onPress={() => void add(false)}>
          {t("settings.translations.addConfirm")}
        </Button>
      </div>
    </SettingDialog>
  );
}

export function ExportDialog({
  onExport,
  onClose,
}: {
  onExport: (scope: ExportScope) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [scope, setScope] = useState<ExportScope>("both");
  return (
    <SettingDialog title={t("settings.translations.exportTitle")} onClose={onClose}>
      <RadioGroup
        label={t("settings.translations.exportScope")}
        value={scope}
        onChange={(value) => setScope(value as ExportScope)}
        options={EXPORT_SCOPES.map((value) => ({
          value,
          label: t(`settings.translations.scopes.${value}`),
        }))}
      />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button onPress={() => onExport(scope)}>{t("settings.translations.export")}</Button>
      </div>
    </SettingDialog>
  );
}

export function ImportDialog({
  orgSlug,
  path,
  onImported,
  onClose,
}: {
  orgSlug: string;
  path: string;
  onImported: (imports: readonly TranslationImport[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; lines: readonly string[] } | null>(
    null,
  );
  const run = async () => {
    if (!file) return;
    setBusy(true);
    setFailure(null);
    try {
      const { imports } = (await uploadFile(orgSlug, path, file)) as {
        imports: TranslationImport[];
      };
      onImported(imports);
    } catch (error) {
      const lines = error instanceof ValidationError ? (error.fieldErrors.file ?? []) : [];
      const message = isAppError(error) ? error.message : t("settings.translations.failed");
      setFailure({ message, lines: lines.filter((line) => line !== message) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingDialog title={t("settings.translations.importTitle")} busy={busy} onClose={onClose}>
      <p className="text-sm text-text-muted">{t("settings.translations.importHelp")}</p>
      <label className="flex flex-col gap-1 text-sm">
        <span>{t("settings.translations.file")}</span>
        <input
          type="file"
          accept=".txt,.zip"
          disabled={busy}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setFailure(null);
          }}
        />
      </label>
      {failure ? (
        <div role="alert" className="text-sm text-danger">
          <p>{failure.message}</p>
          {failure.lines.length ? (
            <ul className="mt-2 max-h-60 list-disc overflow-y-auto pl-5">
              {failure.lines.map((line) => (
                <li key={line} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" isDisabled={busy} onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button isDisabled={!file} isPending={busy} onPress={() => void run()}>
          {t("settings.translations.import")}
        </Button>
      </div>
    </SettingDialog>
  );
}
