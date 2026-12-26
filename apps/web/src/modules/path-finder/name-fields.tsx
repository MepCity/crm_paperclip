"use client";

import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";

export function FinderNameFields({
  name,
  description,
  setName,
  setDescription,
}: {
  name: string;
  description: string;
  setName: (name: string) => void;
  setDescription: (description: string) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="space-y-3">
      <TextField label={t("modules.pathFinder.name")} value={name} onChange={setName} isRequired />
      <label className="block">
        <span className="mb-1 block text-sm">{t("modules.pathFinder.description")}</span>
        <textarea
          value={description}
          maxLength={4000}
          onChange={(event) => setDescription(event.target.value)}
          className="w-full rounded-md border border-border bg-surface px-3 py-2"
          rows={3}
        />
      </label>
    </div>
  );
}
