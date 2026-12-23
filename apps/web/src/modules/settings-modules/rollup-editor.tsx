"use client";

import type { CustomizationField } from "@crm/core/customization";
import { MAX_ROLLUP_CRITERIA, ROLLUP_FUNCTIONS, rollupTakes, rollupType } from "@crm/core/records";
import type { ReactNode } from "react";
import { comparatorsFor } from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import {
  type FieldDraft,
  type RelatedModule,
  relatedOf,
  resultDecimals,
  withRollup,
} from "./field-draft";
import { SETTINGS_MODULES } from "./fields-model";

const input = "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm";

/** The part of the field dialog that says what a rollup summary adds up. */
export function RollupEditor({
  draft,
  onChange,
  related,
  users,
  text,
  decimals,
}: {
  draft: FieldDraft;
  onChange: (change: Partial<FieldDraft>) => void;
  related: readonly RelatedModule[];
  users: readonly ValueUser[] | undefined;
  text: (key: string, values?: Record<string, string | number>) => string;
  decimals: ReactNode;
}) {
  const copy = useSettingsLabel();
  const display = useMetadataDisplayAdapter();
  const { rollup, field: edited } = draft;
  const fields = relatedOf(rollup, related)?.fields ?? [];
  const set = (change: Partial<FieldDraft["rollup"]>) =>
    onChange(withRollup(draft, change, related));
  const labelOf = (module: string, field: CustomizationField) =>
    display.getFieldLabel(module, field);
  const moduleName = (module: string) =>
    copy(Object.entries(SETTINGS_MODULES).find(([, name]) => name === module)?.[0] ?? module);
  // The kind of result stays as it is once the field exists.
  const fits = (name: (typeof ROLLUP_FUNCTIONS)[number], field?: CustomizationField) => {
    const type = rollupType(name, field);
    return type !== null && (!edited || type === edited.dataType);
  };
  const functions = ROLLUP_FUNCTIONS.filter(
    (name) => fits(name) || (name !== "count" && fields.some((field) => fits(name, field))),
  );
  const links = related.flatMap(({ module, links: names, fields: known, subform }) =>
    names.map((name) => {
      const link = known.find((field) => field.apiName === name);
      return {
        value: `${module}.${name}`,
        label: subform
          ? text("subformRowsOf", { name: subform })
          : names.length > 1 && link
            ? `${moduleName(module)} (${labelOf(module, link)})`
            : moduleName(module),
      };
    }),
  );

  return (
    <div className="flex flex-col gap-3">
      <label className="block text-sm text-text">
        {text("rollupModule")}
        <select
          value={rollup.module ? `${rollup.module}.${rollup.field}` : ""}
          disabled={Boolean(edited)}
          onChange={(event) => {
            const [module = "", field = ""] = event.target.value.split(".");
            set({ module, field });
          }}
          className={input}
        >
          <option value="">{text("formulaChoose")}</option>
          {links.map((link) => (
            <option key={link.value} value={link.value}>
              {link.label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm text-text">
          {text("rollupFunction")}
          <select
            value={rollup.function}
            onChange={(event) =>
              set({ function: ROLLUP_FUNCTIONS.find((name) => name === event.target.value) })
            }
            className={input}
          >
            {(functions.length ? functions : (["count"] as const)).map((name) => (
              <option key={name} value={name}>
                {text(`rollupFunctions.${name}`)}
              </option>
            ))}
          </select>
        </label>
        {rollup.function === "count" ? null : (
          <label className="block text-sm text-text">
            {text("rollupField")}
            <select
              value={rollup.aggregate}
              onChange={(event) => set({ aggregate: event.target.value })}
              className={input}
            >
              <option value="">{text("formulaChoose")}</option>
              {fields
                .filter(
                  (field) => rollupTakes(rollup.function, field) && fits(rollup.function, field),
                )
                .map((field) => (
                  <option key={field.id} value={field.apiName}>
                    {labelOf(rollup.module, field)}
                  </option>
                ))}
            </select>
          </label>
        )}
        {resultDecimals(draft) ? decimals : null}
      </div>
      {rollup.module ? (
        <fieldset className="rounded-md border border-border p-3">
          <legend className="px-1 text-sm text-text">{text("rollupCriteria")}</legend>
          {rollup.criteria ? (
            <CriteriaEditor
              module={rollup.module}
              fields={fields.filter((field) => comparatorsFor(field).length > 0)}
              users={users}
              draft={rollup.criteria}
              onChange={(criteria) => set({ criteria })}
              maxRows={MAX_ROLLUP_CRITERIA}
            />
          ) : (
            <p className="text-sm text-text">{text("rollupNested")}</p>
          )}
        </fieldset>
      ) : null}
      <p className="text-sm text-text-muted">{text("rollupHelp")}</p>
    </div>
  );
}
