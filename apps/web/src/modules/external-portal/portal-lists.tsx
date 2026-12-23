"use client";

import type { PortalListField } from "@crm/core/portals";
import type { FieldValue } from "@crm/core/records";
import {
  dependentWrites,
  type FieldDependency,
  NO_CHOICE,
  offeredOptions,
} from "@crm/core/records/field-dependencies";
import { useEffect, useState } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { fetchPortalLists } from "./portal-client";
import { usePortal } from "./portal-context";
import { portalValueText } from "./portal-messages";

export type PortalValues = Record<string, string | readonly string[]>;

/** The lists of a form with their real options; null until they are here, `failed` if never. */
export function usePortalLists(slug: string, module: string, wanted: boolean) {
  const language = useUiLanguage();
  const [lists, setLists] = useState<readonly PortalListField[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    setFailed(false);
    fetchPortalLists(slug, module, language).then(
      (found) => current && setLists(found),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [slug, module, wanted, language]);
  return { lists, failed };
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
