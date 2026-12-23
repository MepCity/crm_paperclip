"use client";

import {
  FUNCTION_CATEGORIES,
  type FunctionInput,
  type StoredFunction,
} from "@crm/core/functions/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { saveFunctionDetails } from "./actions";
import type { Result } from "./result";
import { DialogFrame, LANGUAGE, NO_ANSWER, Refusal } from "./shared";

/** Kinds the reference also has; nothing here would run such a function. */
const LATER_CATEGORIES = ["related_list", "signals"] as const;
const LATER_LANGUAGES = ["Java", "Python", "Node.js"];

/** "Teklif Hatırlat" as `Teklif_Hatirlat`. */
export const apiNameOf = (name: string) =>
  name
    .replaceAll("ı", "i")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^[^A-Za-z]+|_+$/g, "")
    .slice(0, 50);

/** Name, category and description of a new or an existing function. */
export function DetailsDialog({
  orgSlug,
  existing,
  used = false,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  existing?: Pick<StoredFunction, "id" | "revision"> & FunctionInput;
  used?: boolean;
  onClose: () => void;
  onSaved: (saved: StoredFunction) => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState<FunctionInput>({
    name: existing?.name ?? "",
    apiName: existing?.apiName ?? "",
    description: existing?.description ?? "",
    category: existing?.category ?? "standalone",
  });
  const [named, setNamed] = useState(existing !== undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<StoredFunction> | null>(null);
  const place = (path: string) =>
    path === "name" || path === "apiName" || path === "description" || path === "category"
      ? t(`functions.${path}`)
      : undefined;
  return (
    <DialogFrame
      title={t(existing ? "functions.editTitle" : "functions.createTitle")}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const saved = await saveFunctionDetails(orgSlug, draft, existing).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(saved);
          if (saved.ok) onSaved(saved.value);
        }}
      >
        <Refusal result={result} place={place} />
        <Labeled label={t("functions.language")}>
          <select className={controlClass} defaultValue={LANGUAGE} disabled={!!existing}>
            <option>{LANGUAGE}</option>
            {LATER_LANGUAGES.map((name) => (
              <option key={name} disabled>
                {t("functions.notAvailable", { name })}
              </option>
            ))}
          </select>
        </Labeled>
        <p className="text-sm text-text-muted">{t("functions.languageHint")}</p>
        <Labeled label={t("functions.name")}>
          <input
            required
            className={controlClass}
            maxLength={100}
            value={draft.name}
            onChange={(event) => {
              const name = event.target.value;
              setDraft({ ...draft, name, ...(named ? {} : { apiName: apiNameOf(name) }) });
            }}
          />
        </Labeled>
        <Labeled label={t("functions.apiName")}>
          <input
            required
            className={`${controlClass} font-mono`}
            maxLength={50}
            value={draft.apiName}
            onChange={(event) => {
              setNamed(true);
              setDraft({ ...draft, apiName: event.target.value });
            }}
          />
        </Labeled>
        <p className="text-sm text-text-muted">{t("functions.apiNameHint")}</p>
        <Labeled label={t("functions.category")}>
          <select
            className={controlClass}
            disabled={used}
            value={draft.category}
            onChange={(event) =>
              setDraft({ ...draft, category: event.target.value as FunctionInput["category"] })
            }
          >
            {FUNCTION_CATEGORIES.map((id) => (
              <option key={id} value={id}>
                {t(`functions.categories.${id}`)}
              </option>
            ))}
            {LATER_CATEGORIES.map((id) => (
              <option key={id} value={id} disabled>
                {t("functions.notAvailable", { name: t(`functions.categories.${id}`) })}
              </option>
            ))}
          </select>
        </Labeled>
        <p className="text-sm text-text-muted">
          {used ? t("functions.usesHint") : t(`functions.categoryHint.${draft.category}`)}
        </p>
        <Labeled label={t("functions.description")}>
          <textarea
            className={controlClass}
            rows={3}
            maxLength={1000}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("functions.cancel")}
          </Button>
          <Button type="submit" isPending={busy} isDisabled={!draft.name.trim() || !draft.apiName}>
            {t("functions.save")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}
