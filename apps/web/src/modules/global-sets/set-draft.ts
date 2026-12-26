import { MAX_OPTION_LENGTH } from "@crm/core/customization/field-types";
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
export function setError({ name, values }: SetDraft, limit?: number): SetError | null {
  if (!name.trim()) return { key: "settings.globalSets.errors.name" };
  if (!values.length) return { key: "settings.globalSets.errors.empty" };
  if (values.some(({ label }) => !label.trim()))
    return { key: "settings.globalSets.errors.valueEmpty" };
  if (values.some(({ label }) => label.trim().length > MAX_OPTION_LENGTH))
    return {
      key: "settings.globalSets.errors.valueLength",
      values: { max: String(MAX_OPTION_LENGTH) },
    };
  if (limit !== undefined && values.length > limit)
    return {
      key: "serverErrors.messages.globalSetValueLimit",
      values: { max: String(limit) },
    };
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

export type AddLabelsResult =
  | { ok: true; draft: SetDraft; added: number; skipped: number; lastAddedKey?: string }
  | { ok: false; error: SetError };

const isStarterEmptyValue = (item: DraftValue) =>
  item.value === undefined && !item.label.trim() && !item.color;

/**
 * Adds names that are not in the list yet, enforcing the same length and count limits as save.
 * Restores matching unused values; replaces untouched empty rows. When `insertAt` is given,
 * inserts in place of an empty row or right after a filled row.
 */
export function addSetLabels(
  draft: SetDraft,
  labels: readonly string[],
  { insertAt, limit }: { insertAt?: number; limit?: number } = {},
): AddLabelsResult {
  const names = labels.map((label) => label.trim()).filter(Boolean);
  if (!names.length) return { ok: true, draft, added: 0, skipped: 0 };
  if (names.some((name) => name.length > MAX_OPTION_LENGTH)) {
    return {
      ok: false,
      error: {
        key: "settings.globalSets.errors.valueLength",
        values: { max: String(MAX_OPTION_LENGTH) },
      },
    };
  }
  let unused = draft.unused;
  const fresh: DraftValue[] = [];
  const kept = draft.values.filter((item) => !isStarterEmptyValue(item));
  const check = [...kept];
  let skipped = 0;
  for (const name of names) {
    if (check.some(({ label }) => sameText(label, name))) {
      skipped++;
      continue;
    }
    const back = unused.find(({ label }) => sameText(label, name));
    const entry = back ?? newValue(name);
    if (back) unused = unused.filter((item) => item !== back);
    check.push(entry);
    fresh.push(entry);
  }
  if (!fresh.length) return { ok: true, draft, added: 0, skipped };
  let values: DraftValue[];
  if (insertAt === undefined) {
    values = [...kept, ...fresh];
  } else {
    const before: DraftValue[] = [];
    const after: DraftValue[] = [];
    draft.values.forEach((item, index) => {
      if (isStarterEmptyValue(item)) return;
      if (index <= insertAt) before.push(item);
      else after.push(item);
    });
    values = [...before, ...fresh, ...after];
  }
  if (limit !== undefined && values.length > limit) {
    return {
      ok: false,
      error: {
        key: "serverErrors.messages.globalSetValueLimit",
        values: { max: String(limit) },
      },
    };
  }
  return {
    ok: true,
    draft: { ...draft, values, unused },
    added: fresh.length,
    skipped,
    lastAddedKey: fresh.at(-1)?.key,
  };
}

/** Adds the names that are not in the list yet; an unused value with the name comes back. */
export function withLabels(
  draft: SetDraft,
  labels: readonly string[],
): { draft: SetDraft; added: number; skipped: number } {
  const result = addSetLabels(draft, labels);
  return result.ok ? result : { draft, added: 0, skipped: 0 };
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
