"use client";

import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import type { EmailTemplateItem, EmailTemplatesPort } from "@/modules/email-templates/port";

/** Chooses a template: those of the record's module, or all of them without a record. */
export function TemplatePicker({
  port,
  module,
  onSelect,
  onClose,
}: {
  port: EmailTemplatesPort;
  module?: string;
  onSelect: (template: EmailTemplateItem) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [templates, setTemplates] = useState<readonly EmailTemplateItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let live = true;
    port.list().then(
      (result) =>
        live &&
        setTemplates(
          result.templates
            .filter((row) => row.status === "active" && (!module || row.module === module))
            .sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite)),
        ),
      () => live && setError(true),
    );
    return () => {
      live = false;
    };
  }, [port, module]);

  const needle = query.trim().toLocaleLowerCase();
  const rows = (templates ?? []).filter((row) => row.name.toLocaleLowerCase().includes(needle));
  return (
    <DialogFrame title={t("modules.emails.chooseTemplate")} onClose={onClose}>
      <TextField
        label={t("modules.templates.search")}
        hideLabel
        placeholder={t("modules.templates.search")}
        autoFocus
        value={query}
        onChange={setQuery}
      />
      {templates === null && !error ? <Spinner /> : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {t("modules.emails.templateFailed")}
        </p>
      ) : null}
      {templates !== null && rows.length === 0 ? (
        <p className="text-sm text-text-muted">{t("modules.emails.noTemplates")}</p>
      ) : null}
      <ul
        aria-label={t("modules.templates.templates")}
        className="max-h-80 divide-y divide-border overflow-auto"
      >
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              disabled={pending}
              className="flex w-full flex-col px-2 py-2 text-left hover:bg-surface-hover"
              onClick={async () => {
                setPending(true);
                setError(false);
                try {
                  await onSelect(row);
                  onClose();
                } catch {
                  setError(true);
                  setPending(false);
                }
              }}
            >
              <span className="font-semibold">
                {row.isFavorite ? "★ " : ""}
                {row.name}
              </span>
              <span className="truncate text-sm text-text-muted">
                {display.getModulePlural(row.module)}
                {row.subject ? ` · ${row.subject}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </DialogFrame>
  );
}
