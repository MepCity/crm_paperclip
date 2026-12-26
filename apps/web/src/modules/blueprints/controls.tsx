"use client";

import type { ReactNode } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { BlueprintResult } from "./types";

const CODES = [
  "required",
  "invalid",
  "field",
  "value",
  "criteria",
  "state",
  "state_gone",
  "required_state",
  "common",
  "repeated",
  "assignment_rule",
  "attachment",
  "kiosk",
  "widget_limit",
  "widget_missing",
] as const;

type Translate = ReturnType<typeof useUiTranslations>;

/** The sentence of an error code; anything else already is one. */
export function problemText(t: Translate, code: string): string {
  if (code.startsWith("pattern_")) return t("automation.problem.pattern");
  const known = CODES.find((name) => name === code);
  return known ? t(`blueprints.problem.${known}`) : code;
}

/** What went wrong, with one line for every place `where` can name. */
export function Problem({
  result,
  where = () => "",
}: {
  result: BlueprintResult<unknown> | null;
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

/** What to do with the records inside a blueprint that is about to change. */
export function RecordsChoice<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="mb-5 space-y-2 text-md text-text">
      <legend className="mb-2 text-sm text-text-muted">{legend}</legend>
      {options.map(({ id, label }) => (
        <label key={id} className="flex items-start gap-2">
          <input
            type="radio"
            className="mt-1"
            checked={value === id}
            onChange={() => onChange(id)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
