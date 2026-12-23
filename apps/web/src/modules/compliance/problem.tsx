"use client";

import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { Result } from "@/modules/functions/result";

const CODES = ["required", "limit", "module"] as const;

/** What the server refused, in words of this area. */
export function Problem({ result }: { result: Result<unknown> | null }) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  if (!result || result.ok) return null;
  const place = (path: string) => {
    const [area, name = "", part = ""] = path.split(".");
    if (area === "fields") return display.getModulePlural(name);
    if (area === "forms")
      return `${t(`compliance.form.languages.${name === "en" ? "en" : "tr"}`)}, ${t(
        `compliance.form.${part === "statement" ? "statement" : "purpose"}`,
      )}`;
    return t("compliance.fields.modules");
  };
  if (Object.keys(result.fields).some((path) => path.startsWith("consent")))
    return (
      <p role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
        {t("compliance.problems.number")}
      </p>
    );
  const lines = Object.entries(result.fields).flatMap(([path, codes]) =>
    codes.map((code) => {
      const known = CODES.find((one) => one === code);
      return known ? `${place(path)}: ${t(`compliance.problems.${known}`)}` : code;
    }),
  );
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length
        ? lines.map((line) => <p key={line}>{line}</p>)
        : (result.message ?? t("common.error"))}
    </div>
  );
}
