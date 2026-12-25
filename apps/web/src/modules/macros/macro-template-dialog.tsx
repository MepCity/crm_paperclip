"use client";

import { compareText } from "@crm/core/text";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { orgBasePath } from "@/lib/crm-paths";
import { Choice } from "@/modules/automation-rules/controls";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import type { MacroChoices } from "./port";

/** The templates of the module by folder; a click takes one. */
export function MacroTemplateDialog({
  orgSlug,
  choices,
  onSelect,
  onClose,
}: {
  orgSlug: string;
  choices: Pick<MacroChoices, "emailTemplates" | "emailFolders">;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [folder, setFolder] = useState("");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const inFolder = choices.emailTemplates.filter(({ folderId }) => !folder || folderId === folder);
  const shown = inFolder
    .filter(({ name }) => name.toLocaleLowerCase().includes(needle))
    .sort((a, b) => compareText(a.name, b.name));
  return (
    <DialogFrame title={t("macros.templates.title")} onClose={onClose}>
      <div className="flex flex-wrap items-end gap-3">
        <Choice
          label={t("macros.templates.folder")}
          hideLabel
          value={folder}
          options={[
            { id: "", label: t("macros.templates.all") },
            ...choices.emailFolders.map(({ id, name }) => ({ id, label: name })),
          ]}
          onChange={setFolder}
        />
        <div className="min-w-40 flex-1">
          <TextField
            label={t("macros.templates.search")}
            hideLabel
            placeholder={t("macros.templates.search")}
            autoFocus
            value={query}
            onChange={setQuery}
          />
        </div>
        {/* In a tab of its own: the macro on the page behind is not saved yet. */}
        <Link href={`${orgBasePath(orgSlug)}/settings/templates?type=email`} target="_blank">
          + {t("macros.templates.create")}
        </Link>
      </div>
      {shown.length ? (
        <ul
          aria-label={t("macros.templates.title")}
          className="max-h-80 divide-y divide-border overflow-auto"
        >
          {shown.map(({ id, name }) => (
            <li key={id}>
              <button
                type="button"
                className="w-full truncate px-2 py-2 text-left hover:bg-surface-hover"
                onClick={() => onSelect(id)}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-text-muted">
          {t(inFolder.length ? "macros.templates.noMatch" : "macros.templates.empty")}
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
      </div>
    </DialogFrame>
  );
}
