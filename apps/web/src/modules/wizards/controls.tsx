"use client";

import type { FieldDefinition } from "@crm/core/records";
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Named } from "@/modules/automation-rules/types";
import type { WizardResult } from "./types";

const CODES = [
  "required",
  "invalid",
  "limit",
  "texts_limit",
  "widget_limit",
  "query_limit",
  "wizard_queries_limit",
  "binding_field",
  "custom_target",
  "function_required",
  "widget_missing",
  "query_missing",
  "query_admin",
  "query_parameters",
  "name_taken",
  "layout_gone",
  "profile_gone",
  "no_access",
  "empty",
  "home",
  "orphan",
  "loop",
  "no_items",
  "dead_end",
  "no_save",
  "mandatory_missing",
  "mandatory_later",
  "hides_mandatory",
  "hides_itself",
  "field_gone",
  "repeated",
  "no_target",
  "target_gone",
  "second_link",
  "link_and_save",
  "actions_need_save",
  "criteria",
  "later_field",
  "masked",
  "no_effect",
  "not_on_screen",
  "field",
  "value",
] as const;

type Translate = ReturnType<typeof useUiTranslations>;

/** The sentence of an error code such as `mandatory_missing:Company`; anything else already is one. */
export function problemText(
  t: Translate,
  code: string,
  fieldLabel: (name: string) => string = (name) => name,
): string {
  if (code.startsWith("pattern_")) return t("wizards.problem.pattern");
  const [name, field = ""] = code.split(":");
  const known = CODES.find((candidate) => candidate === name);
  return known ? t(`wizards.problem.${known}`, { field: fieldLabel(field) }) : code;
}

/** What went wrong, with one line for every place `where` can name. */
export function Problem({
  result,
  where = () => "",
  fieldLabel,
}: {
  result: WizardResult<unknown> | null;
  where?: (path: string) => string;
  fieldLabel?: (name: string) => string;
}) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  // Two missing values of one rule are one line.
  const problems = new Set(
    Object.entries(result.fields ?? {}).flatMap(([path, codes]) => {
      const place = where(path);
      return codes.map((code) => `${place}${place ? ": " : ""}${problemText(t, code, fieldLabel)}`);
    }),
  );
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      <p className="font-semibold">{result.message}</p>
      {problems.size > 0 && (
        <ul className="list-disc pl-5">
          {[...problems].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A box to tick for every option. */
export function Checklist({
  legend,
  hint,
  options,
  value,
  onChange,
}: {
  legend: string;
  hint?: string;
  options: readonly Named[];
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <fieldset className="space-y-1 text-md text-text">
      <legend className="text-sm text-text-muted">{legend}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {options.map(({ id, name }) => (
          <label key={id} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={value.includes(id)}
              onChange={(event) =>
                onChange(
                  event.target.checked ? [...value, id] : value.filter((other) => other !== id),
                )
              }
            />
            {name}
          </label>
        ))}
      </div>
      {hint && <p className="text-sm text-text-muted">{hint}</p>}
    </fieldset>
  );
}

export function Radios<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: readonly { id: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="space-y-2 text-md text-text">
      <legend className="mb-1 text-sm text-text-muted">{legend}</legend>
      {options.map(({ id, label, hint }) => (
        <label key={id} className="flex items-start gap-2">
          <input
            type="radio"
            className="mt-1"
            checked={value === id}
            onChange={() => onChange(id)}
          />
          <span>
            {label}
            {hint && <span className="block text-sm text-text-muted">{hint}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Every profile, or those that are ticked; an empty list stands for every profile. */
export function ProfileAccess({
  legend,
  profiles,
  value,
  onChange,
}: {
  legend: string;
  profiles: readonly Named[];
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="space-y-2">
      <Checklist
        legend={legend}
        options={[{ id: "", name: t("wizards.allProfiles") }]}
        value={value.length ? [] : [""]}
        onChange={(next) =>
          // Unticking "all" has to leave something chosen: the first profile stands in.
          onChange(next.length ? [] : profiles.slice(0, 1).map(({ id }) => id))
        }
      />
      {value.length > 0 && (
        <Checklist
          legend={t("wizards.chosenProfiles")}
          options={accessNames(profiles, t)}
          value={value}
          onChange={(next) => {
            // An empty list would open it to everybody; the box above does that on purpose.
            if (next.length) onChange(next);
          }}
        />
      )}
    </div>
  );
}

/** Something the reference has and this CRM cannot do yet: shown, but closed, with the reason. */
export function NotYet({ label, note }: { label: string; note: string }) {
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled
        aria-description={note}
        title={note}
        className="w-full cursor-not-allowed rounded-md border border-border border-dashed px-3 py-2 text-left text-md text-text-muted opacity-70"
      >
        {label}
      </button>
      <p className="text-sm text-text-muted">{note}</p>
    </div>
  );
}

export type FieldLabel = (field: Pick<FieldDefinition, "apiName" | "label">) => string;
