"use client";

import type { ReactNode } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { KioskResult } from "./types";

const CODES = [
  "invalid",
  "start",
  "target",
  "reference",
  "type",
  "required",
  "value",
  "record",
  "one_record",
  "repeated",
  "field",
  "fields",
  "owner",
  "required_fields",
  "parent",
  "link",
  "name_repeated",
  "buttons",
  "button_label",
  "options",
  "read_only_required",
  "criteria",
  "branches",
  "loop_empty",
  "loop_open",
  "list",
  "number",
  "endless",
  "nesting",
  "inputs",
  "function",
  "function_gone",
  "function_args",
  "leads_only",
] as const;

type Translate = ReturnType<typeof useUiTranslations>;

/** The sentence of an error code; anything else already is one. */
export function problemText(t: Translate, code: string): string {
  if (code.startsWith("pattern_")) return t("automation.problem.pattern");
  const known = CODES.find((name) => name === code);
  return known ? t(`kiosks.problem.${known}`) : code;
}

/** What went wrong, with one line for every place `where` can name. */
export function Problem({
  result,
  where = () => "",
}: {
  result: KioskResult<unknown> | null;
  where?: (path: string) => ReactNode;
}) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  const problems = Object.entries(result.fields ?? {});
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      <p className="font-semibold">{result.message}</p>
      {problems.length > 0 && (
        <ul className="list-disc pl-5">
          {problems.map(([path, codes]) => {
            const place = where(path);
            return (
              <li key={path}>
                {place}
                {place ? ": " : ""}
                {problemText(t, codes[0] ?? "invalid")}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
