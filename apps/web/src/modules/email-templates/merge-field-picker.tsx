"use client";

import { foldCase } from "@crm/core/text";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { DialogFrame, ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import type { EmailTemplatesPort, MergeField } from "./port";

export function MergeFieldPicker({
  port,
  module,
  names,
  onSelect,
  onClose,
}: {
  port: Pick<EmailTemplatesPort, "listMergeFields">;
  module: string;
  /** What fields and their sources are called when they are more than the module's own. */
  names?: { field: (field: MergeField) => string; source: (source: string) => string };
  onSelect: (field: MergeField) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [fields, setFields] = useState<readonly MergeField[] | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let live = true;
    port.listMergeFields(module).then(
      (rows) => live && setFields(rows),
      (failure) => live && setError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, module]);
  const labelOf = (field: MergeField) => names?.field(field) ?? field.label;
  const words = foldCase(query.trim()).split(/\s+/);
  // "account phone" finds the phone of the linked account.
  const searched = (field: MergeField) =>
    names && field.module.includes("__")
      ? `${names.source(field.module)} ${labelOf(field)}`
      : labelOf(field);
  const rows = (fields ?? []).filter((field) => {
    const text = foldCase(searched(field));
    return words.every((word) => text.includes(word));
  });
  return (
    <DialogFrame title={t("modules.templates.insertField")} onClose={onClose}>
      <TextField
        label={t("modules.templates.searchFields")}
        hideLabel
        placeholder={t("modules.templates.searchFields")}
        autoFocus
        value={query}
        onChange={setQuery}
      />
      {!fields && !error ? <Spinner /> : null}
      <ErrorText error={error} />
      {fields && rows.length === 0 ? (
        <p className="text-sm text-text-muted">{t("modules.templates.noFields")}</p>
      ) : null}
      <ul aria-label={t("modules.templates.insertField")} className="max-h-80 overflow-auto">
        {rows.map((field) => (
          <li key={`${field.module}.${field.name}`}>
            <button
              type="button"
              className="flex w-full justify-between gap-4 px-2 py-2 text-left hover:bg-surface-hover"
              onClick={() => onSelect(field)}
            >
              <span>{labelOf(field)}</span>
              <span className="text-sm text-text-muted">
                {field.module === "Variables"
                  ? t("developer.variables.title")
                  : (names?.source(field.module) ?? display.getModulePlural(field.module))}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </DialogFrame>
  );
}
