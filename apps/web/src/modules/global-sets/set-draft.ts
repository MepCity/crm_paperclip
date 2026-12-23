import { COUNTRY_SET, INDUSTRY_SET, SOURCE_SET } from "@crm/core/customization/global-sets";
import type { PicklistColor, PicklistOption } from "@crm/core/records";
import type { GlobalSetDetails, GlobalSetInput } from "@crm/core/records/global-set-service";
import { sameText } from "@crm/core/text";
import type { MessageKey } from "@/i18n/catalogs";

export interface DraftValue {
  key: string;
  /** What the records hold; absent for a new value. */
  value?: string;
  label: string;
  color?: PicklistColor;
}
export interface SetDraft {
  name: string;
  description: string;
  values: readonly DraftValue[];
  unused: readonly DraftValue[];
  alphabetical: boolean;
  colors: boolean;
}

let keys = 0;
export const newValue = (label = ""): DraftValue => ({ key: `value-${++keys}`, label });
const draftValue = ({ storedValue, displayValue, color }: PicklistOption): DraftValue => ({
  ...newValue(displayValue),
  value: storedValue,
  ...(color ? { color } : {}),
});

export const emptySet = (labels: readonly string[]): SetDraft => ({
  ...{ name: "", description: "", unused: [], alphabetical: false, colors: false },
  values: labels.map((label) => newValue(label)),
});
export const draftOfSet = (set: GlobalSetDetails): SetDraft => ({
  name: set.name,
  description: set.description,
  values: set.values.map(draftValue),
  unused: set.unused.map(draftValue),
  alphabetical: set.alphabetical,
  colors: set.colors,
});

const plain = ({ value, label, color }: DraftValue) => ({
  ...(value === undefined ? {} : { value }),
  label: label.trim(),
  ...(color ? { color } : {}),
});
export const inputOf = (draft: SetDraft, replace: Record<string, string> = {}): GlobalSetInput => ({
  name: draft.name.trim(),
  description: draft.description.trim(),
  values: draft.values.map(plain),
  unused: draft.unused.flatMap((one) =>
    one.value === undefined ? [] : [{ ...plain(one), value: one.value }],
  ),
  alphabetical: draft.alphabetical,
  colors: draft.colors,
  replace,
});

export interface SetError {
  key: MessageKey;
  values?: Record<string, string>;
}
/** The first thing that keeps the set from being saved. */
export function setError({ name, values }: SetDraft): SetError | null {
  if (!name.trim()) return { key: "settings.globalSets.errors.name" };
  if (!values.length) return { key: "settings.globalSets.errors.empty" };
  if (values.some(({ label }) => !label.trim()))
    return { key: "settings.globalSets.errors.valueEmpty" };
  const seen = new Set<string>();
  for (const { label } of values) {
    const text = label.trim().toLocaleLowerCase("tr");
    if (seen.has(text))
      return { key: "settings.globalSets.errors.valueRepeated", values: { name: label.trim() } };
    seen.add(text);
  }
  return null;
}

/** Takes a value out of use. One the records may hold stays among the unused ones. */
export const withoutValue = (draft: SetDraft, key: string): SetDraft => {
  const gone = draft.values.find((one) => one.key === key);
  return {
    ...draft,
    values: draft.values.filter((one) => one !== gone),
    unused: gone?.value === undefined ? draft.unused : [...draft.unused, gone],
  };
};
export const withRestored = (draft: SetDraft, keysBack: ReadonlySet<string>): SetDraft => ({
  ...draft,
  values: [...draft.values, ...draft.unused.filter(({ key }) => keysBack.has(key))],
  unused: draft.unused.filter(({ key }) => !keysBack.has(key)),
});

/** Adds the names that are not in the list yet; an unused value with the name comes back. */
export function withLabels(
  draft: SetDraft,
  labels: readonly string[],
): { draft: SetDraft; added: number; skipped: number } {
  let next: SetDraft = {
    ...draft,
    values: draft.values.filter(({ label, value }) => value || label.trim()),
  };
  let added = 0;
  const names = labels.map((label) => label.trim()).filter(Boolean);
  for (const name of names) {
    if (next.values.some(({ label }) => sameText(label, name))) continue;
    const back = next.unused.find(({ label }) => sameText(label, name));
    next = back
      ? withRestored(next, new Set([back.key]))
      : { ...next, values: [...next.values, newValue(name)] };
    added++;
  }
  return { draft: next, added, skipped: names.length - added };
}

/** The stored values the draft takes out of the set as it was loaded. */
export function removedValues(set: GlobalSetDetails | undefined, draft: SetDraft): string[] {
  const kept = new Set(draft.values.map(({ value }) => value));
  const back = (label: string) =>
    draft.values.some((one) => one.value === undefined && sameText(one.label, label));
  return (set?.values ?? [])
    .filter(({ storedValue, displayValue }) => !kept.has(storedValue) && !back(displayValue))
    .map(({ storedValue }) => storedValue);
}

/** What the ready-made sets are called until somebody gives them another name. */
const READY_NAMES: Readonly<Record<string, string>> = {
  [SOURCE_SET]: "Source",
  [INDUSTRY_SET]: "Industry",
  [COUNTRY_SET]: "Countries and States List",
};
/** The name of a set in the language of the person. */
export const shownName = (t: (key: MessageKey) => string, set: { id: string; name: string }) =>
  READY_NAMES[set.id] === set.name
    ? t(`settings.globalSets.names.${set.id}` as MessageKey)
    : set.name;

/** What the field dialog offers as the source of the values. */
export interface SetChoice {
  id: string;
  name: string;
  options: readonly PicklistOption[];
}

export const PREDEFINED_LISTS = [
  ...["days", "months", "quarters", "gender", "marital", "education", "employment", "age"],
  ...["satisfaction", "agreement", "frequency", "priority", "sizes", "payment"],
] as const;
