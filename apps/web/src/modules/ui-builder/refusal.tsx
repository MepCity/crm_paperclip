"use client";

import { useUiTranslations } from "@/i18n/client-provider";
import type { Failure } from "@/modules/functions/result";

/** Why the server refused something: the sentences of its fields, or its own. */
export function Refusal({ failure }: { failure: Failure | null }) {
  const t = useUiTranslations();
  if (!failure) return null;
  const sentences = [...new Set(Object.values(failure.fields).flat())];
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {sentences.length ? (
        <ul className="space-y-1">
          {sentences.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      ) : (
        (failure.message ?? t("common.error"))
      )}
    </div>
  );
}
export const FAILED: Failure = { ok: false, message: null, fields: {} };
