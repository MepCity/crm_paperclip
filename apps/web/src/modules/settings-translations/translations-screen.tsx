"use client";

import { isAppError } from "@crm/core/errors";
import {
  type ExportScope,
  TRANSLATION_LANGUAGES,
  type TranslationImport,
  type TranslationLanguage,
  type TranslationSetup,
} from "@crm/core/translations/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { AddLanguageDialog, ExportDialog, ImportDialog } from "./dialogs";
import { ImportHistory } from "./import-history";

export const TRANSLATIONS_PATH = "/crm/v2.2/settings/translations";
type Tab = "settings" | "history";
type Open =
  | { dialog: "disable" | "add" | "import" }
  | { dialog: "export"; language: TranslationLanguage | "all" }
  | { dialog: "remove"; language: TranslationLanguage };

/** The browser saves the file itself; the link carries the organization, as every download does. */
function download(orgSlug: string, language: TranslationLanguage | "all", scope: ExportScope) {
  const query = new URLSearchParams({ org: orgSlug, language, scope });
  const link = document.createElement("a");
  link.href = `${TRANSLATIONS_PATH}/export?${query}`;
  link.download = "";
  link.click();
}

export function TranslationsScreen({
  orgSlug,
  initial,
  users,
}: {
  orgSlug: string;
  initial: TranslationSetup;
  /** Names of the people in the history, by id. */
  users: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [setup, setSetup] = useState(initial);
  const [tab, setTab] = useState<Tab>("settings");
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const languageName = (language: string) =>
    language === "en" || language === "tr"
      ? t(`settings.translations.languages.${language}`)
      : language;
  const close = (isOpen: boolean) => {
    if (!isOpen) setOpen(null);
  };

  /** Runs one change, shows its result here and the new names everywhere else. */
  async function change(path: string, method: string, body?: unknown): Promise<boolean> {
    setBusy(true);
    try {
      setSetup((await apiFetch(orgSlug, path, { method, body })) as TranslationSetup);
      router.refresh();
      return true;
    } catch (error) {
      toast({
        variant: "danger",
        title: t("settings.translations.failed"),
        message: isAppError(error) ? error.message : undefined,
      });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const reload = () => change(TRANSLATIONS_PATH, "GET");
  const setEnabled = (enabled: boolean) => change(TRANSLATIONS_PATH, "PUT", { enabled });
  const languagePath = (language: string) => `${TRANSLATIONS_PATH}/languages/${language}`;

  const missing = TRANSLATION_LANGUAGES.filter(
    (language) => !setup.languages.some((added) => added.language === language),
  );

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      <div
        role="tablist"
        aria-label={t("settings.translations.tabs")}
        className="flex gap-8 border-b border-border px-6"
      >
        {(["settings", "history"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`translations-tab-${id}`}
            aria-selected={tab === id}
            aria-controls="translations-panel"
            onClick={() => setTab(id)}
            className={`py-4 text-md ${
              tab === id
                ? "border-b-2 border-primary font-semibold text-text"
                : "text-text-muted hover:text-text"
            }`}
          >
            {t(`settings.translations.${id}Tab`)}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="translations-panel"
        aria-labelledby={`translations-tab-${tab}`}
        className="flex flex-col items-start gap-4 p-6"
      >
        {tab === "history" ? (
          <ImportHistory
            orgSlug={orgSlug}
            imports={setup.imports}
            users={users}
            languageName={languageName}
            onUndone={reload}
          />
        ) : (
          <>
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-semibold text-text">
                {t("settings.translations.title")}
              </h2>
              <Switch
                hideLabel
                label={t("settings.translations.enable")}
                isSelected={setup.enabled}
                isDisabled={busy}
                onChange={(on) => (on ? void setEnabled(true) : setOpen({ dialog: "disable" }))}
              />
            </div>
            <p className="max-w-3xl text-md text-text">{t("settings.translations.intro")}</p>
            {setup.enabled ? (
              <>
                <div className="flex flex-wrap gap-2">
                  {missing.length ? (
                    <Button onPress={() => setOpen({ dialog: "add" })}>
                      {t("settings.translations.add")}
                    </Button>
                  ) : null}
                  {setup.languages.length ? (
                    <>
                      <Button variant="secondary" onPress={() => setOpen({ dialog: "import" })}>
                        {t("settings.translations.import")}
                      </Button>
                      <Button
                        variant="secondary"
                        onPress={() => setOpen({ dialog: "export", language: "all" })}
                      >
                        {t("settings.translations.exportAll")}
                      </Button>
                    </>
                  ) : null}
                </div>
                {setup.languages.length ? (
                  <table className="w-full max-w-3xl text-left text-md">
                    <thead className="border-b border-border text-sm text-text-muted">
                      <tr>
                        <th className="py-2 pr-4 font-normal">
                          {t("settings.translations.language")}
                        </th>
                        <th className="py-2 pr-4 font-normal">
                          {t("settings.translations.translated")}
                        </th>
                        <th className="py-2 pr-4 font-normal">
                          {t("settings.translations.status")}
                        </th>
                        <th className="py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {setup.languages.map(({ language, active, translated }) => {
                        const name = languageName(language);
                        return (
                          <tr key={language} className="border-b border-border">
                            <td className="py-3 pr-4">{name}</td>
                            <td className="py-3 pr-4">{translated}</td>
                            <td className="py-3 pr-4">
                              <Switch
                                hideLabel
                                label={t("settings.translations.statusOf", { language: name })}
                                isSelected={active}
                                isDisabled={busy}
                                onChange={(on) =>
                                  void change(languagePath(language), "PATCH", { active: on })
                                }
                              />
                            </td>
                            <td className="py-3 text-right">
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={t("settings.translations.exportOf", { language: name })}
                                onPress={() => setOpen({ dialog: "export", language })}
                              >
                                {t("settings.translations.export")}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={t("settings.translations.removeOf", { language: name })}
                                onPress={() => setOpen({ dialog: "remove", language })}
                              >
                                {t("common.actions.delete")}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-md">{t("settings.translations.none")}</p>
                )}
              </>
            ) : null}
          </>
        )}
      </div>
      {open?.dialog === "disable" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={close}
          title={t("settings.translations.disableTitle")}
          message={t("settings.translations.disableMessage")}
          confirmLabel={t("settings.translations.disableConfirm")}
          cancelLabel={t("common.actions.cancel")}
          onConfirm={async () => {
            if (await setEnabled(false)) setOpen(null);
          }}
        />
      ) : null}
      {open?.dialog === "remove" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={close}
          title={t("settings.translations.removeTitle", { language: languageName(open.language) })}
          message={t("settings.translations.removeMessage")}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          onConfirm={async () => {
            if (await change(languagePath(open.language), "DELETE")) setOpen(null);
          }}
        />
      ) : null}
      {open?.dialog === "add" ? (
        <AddLanguageDialog
          languages={missing.map((language) => ({ id: language, name: languageName(language) }))}
          onClose={() => setOpen(null)}
          onAdd={async (language, thenExport) => {
            if (!(await change(`${TRANSLATIONS_PATH}/languages`, "POST", { language }))) return;
            setOpen(null);
            if (thenExport) download(orgSlug, language, "both");
          }}
        />
      ) : null}
      {open?.dialog === "export" ? (
        <ExportDialog
          onClose={() => setOpen(null)}
          onExport={(scope) => {
            download(orgSlug, open.language, scope);
            setOpen(null);
          }}
        />
      ) : null}
      {open?.dialog === "import" ? (
        <ImportDialog
          orgSlug={orgSlug}
          path={`${TRANSLATIONS_PATH}/imports`}
          onClose={() => setOpen(null)}
          onImported={(imports) => {
            setOpen(null);
            toast({ variant: "success", title: importedText(imports) });
            void reload();
          }}
        />
      ) : null}
    </div>
  );

  function importedText(imports: readonly TranslationImport[]) {
    const total = (key: "added" | "updated" | "removed" | "skipped") =>
      imports.reduce((sum, one) => sum + one[key], 0);
    return t("settings.translations.imported", {
      added: total("added"),
      updated: total("updated"),
      removed: total("removed"),
      skipped: total("skipped"),
    });
  }
}
