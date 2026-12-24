"use client";

import type { PortalInput, PortalListField } from "@crm/core/portals";
import type { FieldValue } from "@crm/core/records";
import {
  dependentWrites,
  type FieldDependency,
  NO_CHOICE,
  offeredOptions,
} from "@crm/core/records/field-dependencies";
import { useEffect, useState } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { fetchPortalForm, fetchPortalLists } from "./portal-client";
import { usePortal } from "./portal-context";
import { portalFieldLabel, portalValueText } from "./portal-messages";

export type PortalValues = Record<string, string | readonly string[]>;

/**
 * The lists of a form with their real options; null until they are here, `failed` if never. A
 * partner names the record, or null for a new one, and gets the kind of every field as well.
 */
export function usePortalLists(
  slug: string,
  module: string,
  wanted: boolean,
  partnerRecord?: string | null,
) {
  const language = useUiLanguage();
  const [lists, setLists] = useState<readonly PortalListField[] | null>(null);
  const [inputs, setInputs] = useState<readonly PortalInput[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    setFailed(false);
    const form =
      partnerRecord === undefined
        ? fetchPortalLists(slug, module, language).then((fields) => ({ fields, inputs: null }))
        : fetchPortalForm(slug, module, language, partnerRecord);
    form.then(
      (found) => {
        if (!current) return;
        setLists(found.fields);
        setInputs(found.inputs ?? null);
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [slug, module, wanted, language, partnerRecord]);
  return { lists, inputs, failed };
}

const dependenciesOf = (lists: readonly PortalListField[]): FieldDependency[] =>
  lists.flatMap(({ apiName, dependsOn }) => (dependsOn ? [{ ...dependsOn, child: apiName }] : []));

/** The values after a choice; what no longer fits it is emptied where the visitor sees it. */
export function withChoice(
  lists: readonly PortalListField[],
  values: PortalValues,
  apiName: string,
  value: string | readonly string[],
): PortalValues {
  const next = { ...values, [apiName]: value };
  const writes = dependentWrites(dependenciesOf(lists), next as Record<string, FieldValue>, [
    apiName,
  ]);
  for (const [name, left] of Object.entries(writes)) next[name] = (left ?? "") as string;
  return next;
}

/** A list as the server takes it; nothing chosen is null. */
export const chosenValue = (value: string | readonly string[] | undefined) =>
  !value?.length || value === NO_CHOICE ? null : value;

export function PortalListInput({
  module,
  id,
  testId,
  list,
  lists,
  values,
  onChange,
}: {
  module: string;
  id: string;
  testId: string;
  list: PortalListField;
  lists: readonly PortalListField[];
  values: PortalValues;
  onChange: (values: PortalValues) => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const { session } = usePortal();
  const { apiName, several } = list;
  const options =
    offeredOptions(
      dependenciesOf(lists),
      { apiName, picklist: list.options },
      values as Record<string, FieldValue>,
    ) ?? [];
  const none = options.some((option) => option.storedValue === NO_CHOICE);
  const value = values[apiName];
  const shown = several ? [value || []].flat() : value || (none ? NO_CHOICE : "");
  // A stored value the form no longer offers is shown until the visitor changes it.
  const extra = [shown].flat().filter((one) => one && !options.some((o) => o.storedValue === one));
  const nameOf = (one: string) =>
    list.options.find(({ storedValue }) => storedValue === one)?.displayValue ??
    portalValueText(session?.valueNames, language, module, apiName, one);
  return (
    <select
      id={id}
      data-testid={testId}
      multiple={several}
      value={shown as string | string[]}
      onChange={(event) =>
        onChange(
          withChoice(
            lists,
            values,
            apiName,
            several
              ? [...event.target.selectedOptions].map((option) => option.value)
              : event.target.value,
          ),
        )
      }
      className="mt-1 block w-full rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-text)] focus:border-[var(--color-primary)] focus:outline-none"
    >
      {!several && !none && <option value="">{t("publicPages.webform.selectPlaceholder")}</option>}
      {extra.map((one) => (
        <option key={one} value={one}>
          {nameOf(one)}
        </option>
      ))}
      {options.map((option) => (
        <option key={option.storedValue} value={option.storedValue}>
          {option.displayValue}
        </option>
      ))}
    </select>
  );
}

const NUMBERS = new Set(["currency", "decimal", "double", "integer", "percent", "bigint"]);
const INPUT_TYPES: Readonly<Record<string, string>> = {
  date: "date",
  email: "email",
  phone: "tel",
};

/** What the visitor filled in, as the server takes it; an emptied field is null. */
export function portalInputValues(
  inputs: readonly PortalInput[],
  lists: readonly PortalListField[],
  values: PortalValues,
): Record<string, unknown> {
  return Object.fromEntries(
    inputs.map(({ apiName, dataType }) => {
      const value = values[apiName];
      if (lists.some((list) => list.apiName === apiName)) return [apiName, chosenValue(value)];
      if (dataType === "boolean") return [apiName, value === "true"];
      const text = typeof value === "string" ? value.trim() : "";
      if (!text) return [apiName, null];
      // What is no number goes as it was typed; the server says what is wrong with it.
      const number = NUMBERS.has(dataType) ? Number(text.replace(",", ".")) : Number.NaN;
      return [apiName, Number.isNaN(number) ? text : number];
    }),
  );
}

/** One control for each field a partner may fill in, with the kind the field has. */
export function PortalInputs({
  module,
  inputs,
  lists,
  values,
  onChange,
}: {
  module: string;
  inputs: readonly PortalInput[];
  lists: readonly PortalListField[];
  values: PortalValues;
  onChange: (values: PortalValues) => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  return inputs.map(({ apiName, dataType, required, maxLength }) => {
    const id = `field-${apiName}`;
    const list = lists.find((one) => one.apiName === apiName);
    const value = values[apiName];
    const text = typeof value === "string" ? value : "";
    const common = {
      id,
      "data-testid": `portal-input-${apiName}`,
      required,
      className:
        "mt-1 block w-full rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-text)] focus:border-[var(--color-primary)] focus:outline-none",
    };
    const typed = {
      ...common,
      value: text,
      maxLength,
      onChange: (event: { target: { value: string } }) =>
        onChange({ ...values, [apiName]: event.target.value }),
    };
    return (
      <div key={apiName} className={dataType === "textarea" ? "sm:col-span-2" : undefined}>
        <label htmlFor={id} className="block text-xs font-semibold text-[var(--color-text)]">
          {portalFieldLabel(apiName, t, language)}
          {required && <span className="text-red-500"> *</span>}
        </label>
        {list ? (
          <PortalListInput
            module={module}
            id={id}
            testId={common["data-testid"]}
            list={list}
            lists={lists}
            values={values}
            onChange={onChange}
          />
        ) : dataType === "boolean" ? (
          <input
            id={id}
            data-testid={common["data-testid"]}
            type="checkbox"
            className="mt-2 size-4"
            checked={text === "true"}
            onChange={(event) => onChange({ ...values, [apiName]: String(event.target.checked) })}
          />
        ) : dataType === "textarea" ? (
          <textarea rows={4} {...typed} />
        ) : (
          <input
            type={INPUT_TYPES[dataType] ?? "text"}
            inputMode={NUMBERS.has(dataType) ? "decimal" : undefined}
            {...typed}
          />
        )}
      </div>
    );
  });
}
