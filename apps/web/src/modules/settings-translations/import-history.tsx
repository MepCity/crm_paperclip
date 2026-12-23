"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime } from "@crm/core/format";
import {
  HISTORY_DAYS,
  type TranslationImport,
  type TranslationImportDetails,
} from "@crm/core/translations/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { useFormat } from "@/lib/format-context";
import { SettingDialog } from "./dialogs";

const importPath = (id: string) => `/crm/v2.2/settings/translations/imports/${id}`;

export function ImportHistory({
  orgSlug,
  imports,
  users,
  languageName,
  onUndone,
}: {
  orgSlug: string;
  imports: readonly TranslationImport[];
  users: Readonly<Record<string, string>>;
  languageName: (language: string) => string;
  onUndone: () => Promise<unknown>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [undoing, setUndoing] = useState<TranslationImport | null>(null);
  const [shown, setShown] = useState<{
    fileName: string;
    details: TranslationImportDetails;
  } | null>(null);
  const failed = (error: unknown) =>
    toast({
      variant: "danger",
      title: t("settings.translations.failed"),
      message: isAppError(error) ? error.message : undefined,
    });

  async function showDetails({ id, fileName }: TranslationImport) {
    try {
      const details = (await apiFetch(orgSlug, importPath(id))) as TranslationImportDetails;
      setShown({ fileName, details });
    } catch (error) {
      failed(error);
    }
  }
  async function undo({ id }: TranslationImport) {
    try {
      const { restored, kept } = (await apiFetch(orgSlug, `${importPath(id)}/undo`, {
        method: "POST",
      })) as { restored: number; kept: number };
      toast({ variant: "success", title: t("settings.translations.undoDone", { restored, kept }) });
    } catch (error) {
      failed(error);
    }
    await onUndone();
    setUndoing(null);
  }

  if (!imports.length) return <p className="text-md">{t("settings.translations.historyNone")}</p>;
  const columns = [
    "fileName",
    "language",
    "by",
    "when",
    "added",
    "updated",
    "removed",
    "skipped",
  ] as const;
  return (
    <>
      <p className="text-sm text-text-muted">
        {t("settings.translations.historyHelp", { days: HISTORY_DAYS })}
      </p>
      <div className="w-full overflow-x-auto">
        <table className="w-full text-left text-md">
          <thead className="border-b border-border text-sm text-text-muted">
            <tr>
              {columns.map((column) => (
                <th key={column} className="py-2 pr-4 font-normal">
                  {t(`settings.translations.${column}`)}
                </th>
              ))}
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {imports.map((one) => (
              <tr key={one.id} className="border-b border-border">
                <td className="py-3 pr-4 break-all">{one.fileName}</td>
                <td className="py-3 pr-4">{languageName(one.language)}</td>
                <td className="py-3 pr-4">{users[one.importedBy] ?? "—"}</td>
                <td className="py-3 pr-4">{formatDateTime(one.importedAt, format)}</td>
                <td className="py-3 pr-4">{one.added}</td>
                <td className="py-3 pr-4">{one.updated}</td>
                <td className="py-3 pr-4">{one.removed}</td>
                <td className="py-3 pr-4">{one.skipped}</td>
                <td className="py-3 text-right whitespace-nowrap">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("settings.translations.detailsOf", { file: one.fileName })}
                    onPress={() => void showDetails(one)}
                  >
                    {t("settings.translations.details")}
                  </Button>
                  {one.undoneAt ? (
                    <span className="text-sm text-text-muted">
                      {t("settings.translations.undoneBy", {
                        name: users[one.undoneBy ?? ""] ?? "—",
                      })}
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("settings.translations.undoOf", { file: one.fileName })}
                      onPress={() => setUndoing(one)}
                    >
                      {t("settings.translations.undo")}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {undoing ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setUndoing(null)}
          title={t("settings.translations.undoTitle")}
          message={t("settings.translations.undoMessage")}
          confirmLabel={t("settings.translations.undoConfirm")}
          cancelLabel={t("common.actions.cancel")}
          onConfirm={() => undo(undoing)}
        />
      ) : null}
      {shown ? (
        <SettingDialog
          title={t("settings.translations.detailsOf", { file: shown.fileName })}
          onClose={() => setShown(null)}
        >
          <Details details={shown.details} />
          <div className="flex justify-end">
            <Button variant="secondary" onPress={() => setShown(null)}>
              {t("common.actions.close")}
            </Button>
          </div>
        </SettingDialog>
      ) : null}
    </>
  );
}

function Details({ details }: { details: TranslationImportDetails }) {
  const t = useUiTranslations();
  const { added, updated, removed, gone } = details;
  const parts = [
    { kind: "added", rows: added.map(({ key, text }) => [key, text]) },
    {
      kind: "updated",
      rows: updated.map(({ key, before, text }) => [key, `${before} → ${text}`]),
    },
    { kind: "removed", rows: removed.map(({ key, before }) => [key, before]) },
    { kind: "gone", rows: gone.map((key) => [key, ""]) },
  ] as const;
  const filled = parts.filter(({ rows }) => rows.length);
  if (!filled.length) return <p className="text-md">{t("settings.translations.detailsNone")}</p>;
  return filled.map(({ kind, rows }) => (
    <section key={kind}>
      <h3 className="text-sm font-semibold text-text">{t(`settings.translations.${kind}`)}</h3>
      <dl className="mt-1 text-sm">
        {rows.map(([key, text]) => (
          <div key={key} className="py-1">
            <dt className="break-all text-text-muted">{key}</dt>
            {text ? <dd className="text-text">{text}</dd> : null}
          </div>
        ))}
      </dl>
    </section>
  ));
}
