"use client";

import { foldCase } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useModuleNames, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { sendFieldCommand } from "./fields-api";
import type { ModuleSummary } from "./port";

const input = "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm";
const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";
const builtIn = english.metadata.modules as Record<string, { singular: string; plural: string }>;

/** Changes the two names a module is shown with; its API name and records stay as they are. */
export function RenameModuleDialog({
  orgSlug,
  row,
  others,
  onClose,
}: {
  orgSlug: string;
  row: ModuleSummary & { editor: NonNullable<ModuleSummary["editor"]> };
  /** Names the other modules are shown with. */
  others: readonly string[];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const renamed = Boolean(useModuleNames()?.[row.apiName]);
  const router = useRouter();
  const titleId = useId();
  const own = builtIn[row.apiName];
  const [singular, setSingular] = useState(display.getModuleSingular(row.apiName, own?.singular));
  const [plural, setPlural] = useState(display.getModulePlural(row.apiName, own?.plural));
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = sending || refreshing;
  const text = (key: string, values?: Record<string, string>) =>
    t(`settings.moduleNames.${key}` as MessageKey, values);

  async function save(names: { singularLabel: string; pluralLabel: string }) {
    setSending(true);
    const result = await sendFieldCommand(
      orgSlug,
      row.editor.module,
      "PATCH",
      "module",
      row.editor.revision,
      { type: "module.patch", properties: names },
    );
    setSending(false);
    if (!result.ok) {
      setError(
        result.stale
          ? t("settings.fieldEditor.errors.stale")
          : result.message || t("settings.fieldEditor.errors.save"),
      );
      if (result.stale) startRefresh(() => router.refresh());
      return;
    }
    // The menu, the lists and the forms take the name from the organization layout.
    startRefresh(() => {
      router.refresh();
      onClose();
    });
  }

  function submit() {
    const names = { singularLabel: singular.trim(), pluralLabel: plural.trim() };
    if (!names.singularLabel || !names.pluralLabel) return setError(text("missing"));
    if (others.some((name) => foldCase(name) === foldCase(names.pluralLabel)))
      return setError(text("taken"));
    return save(names);
  }

  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      panelStyle={{ width: "28rem", maxWidth: "100vw" }}
      aria-labelledby={titleId}
    >
      <form
        className="flex flex-col gap-3 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) submit();
        }}
      >
        <h2 id={titleId} className="text-base font-semibold text-text">
          {text("title", { module: display.getModulePlural(row.apiName, own?.plural) })}
        </h2>
        <label className="block text-sm text-text">
          {text("singular")}
          <input
            className={input}
            value={singular}
            maxLength={50}
            onChange={(event) => setSingular(event.target.value)}
          />
        </label>
        <label className="block text-sm text-text">
          {text("plural")}
          <input
            className={input}
            value={plural}
            maxLength={50}
            onChange={(event) => setPlural(event.target.value)}
          />
        </label>
        <p className="text-sm text-text-muted">{text("help")}</p>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          {renamed && own ? (
            <button
              type="button"
              className={`mr-auto ${button}`}
              disabled={busy}
              onClick={() => save({ singularLabel: own.singular, pluralLabel: own.plural })}
            >
              {text("restore")}
            </button>
          ) : null}
          <button type="button" className={button} onClick={onClose} disabled={busy}>
            {t("common.actions.cancel")}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-primary px-4 py-1 text-sm font-semibold text-primary-text disabled:opacity-60"
          >
            {t("common.actions.save")}
          </button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
