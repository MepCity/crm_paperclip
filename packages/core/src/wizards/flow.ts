import type { RuleCriteria } from "../automation/pattern";
import { criteriaFromPattern } from "../automation/pattern";
import type { FieldDefinition, FieldValue, RecordData } from "../records/contract";
import { type CriteriaRuntime, matches } from "../records/fixture/query";
import {
  screenFields,
  type WizardButton,
  type WizardDefinition,
  type WizardRule,
  type WizardScreen,
  wizardPath,
} from "./model";

/** Who fills a wizard in, and for what. The browser and the server ask the same questions. */
export interface WizardReader {
  mode: "create" | "edit";
  profileId: string;
  runtime: CriteriaRuntime;
  /** The fields this person sees of the module. */
  fields: ReadonlyMap<string, FieldDefinition>;
  /** Fields the form writes together with a placed one; they are hidden and locked with it. */
  companions: Readonly<Record<string, readonly string[]>>;
  /** The stored record; empty for a new one. */
  base: RecordData["fields"];
}

export interface WizardState {
  /** The values with those the rules set, and without what is hidden. */
  values: Record<string, FieldValue>;
  /** Values that rules set, by field. */
  set: ReadonlyMap<string, FieldValue>;
  hidden: ReadonlySet<string>;
  hiddenSections: ReadonlySet<string>;
  hiddenTexts: ReadonlySet<string>;
  hiddenWidgets: ReadonlySet<string>;
  required: ReadonlySet<string>;
  locked: ReadonlySet<string>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function met(criteria: RuleCriteria, values: RecordData["fields"], reader: WizardReader): boolean {
  // A field this person does not see, or that is gone, would match everything.
  if (
    criteria.rows.some(
      (row) => !reader.fields.has(row.field) || reader.fields.get(row.field)?.masked,
    )
  )
    return false;
  return matches(
    { id: "", fields: values },
    criteriaFromPattern(criteria),
    reader.runtime,
    reader.fields,
  );
}

const counts = (rule: WizardRule, mode: WizardReader["mode"]) =>
  rule.on === "create_or_edit" || rule.on === mode;

function pass(
  screens: readonly WizardScreen[],
  typed: Readonly<Record<string, FieldValue | undefined>>,
  before: RecordData["fields"],
  reader: WizardReader,
): WizardState {
  const shownFields = new Map<string, boolean>();
  const shownSections = new Map<string, boolean>();
  const shownTexts = new Map<string, boolean>();
  const shownWidgets = new Map<string, boolean>();
  const set = new Map<string, FieldValue>();
  const required = new Set<string>();
  const locked = new Set<string>();
  const show = (map: Map<string, boolean>, names: readonly string[], applies: boolean) => {
    for (const name of names) map.set(name, applies || map.get(name) === true);
  };
  for (const { rules } of screens)
    for (const rule of rules) {
      if (!counts(rule, reader.mode)) continue;
      const applies = met(rule.criteria as RuleCriteria, before, reader);
      show(shownFields, rule.showFields, applies);
      show(shownSections, rule.showSections, applies);
      show(shownTexts, rule.showTexts, applies);
      show(shownWidgets, rule.showWidgets ?? [], applies);
      if (!applies) continue;
      for (const name of rule.requireFields) required.add(name);
      for (const { field, value } of rule.setValues) set.set(field, value as FieldValue);
      if (!rule.lockExcept.includes(reader.profileId))
        for (const name of rule.lockFields) locked.add(name);
    }
  const off = (map: ReadonlyMap<string, boolean>) =>
    new Set([...map].flatMap(([name, shown]) => (shown ? [] : [name])));
  const hiddenSections = off(shownSections);
  const hidden = off(shownFields);
  for (const { sections } of screens)
    for (const { id, items } of sections)
      if (hiddenSections.has(id))
        for (const item of items) if (item.kind === "field") hidden.add(item.field);
  for (const names of [hidden, locked])
    for (const name of [...names])
      for (const other of reader.companions[name] ?? []) names.add(other);
  const values: Record<string, FieldValue> = { ...reader.base };
  for (const [name, value] of Object.entries(typed)) if (value !== undefined) values[name] = value;
  for (const [name, value] of set)
    if (reader.fields.get(name)?.readOnly === false) values[name] = value;
  // What nobody sees does not count: a new record has it empty, a stored one keeps its own.
  for (const name of hidden) {
    required.delete(name);
    set.delete(name);
    values[name] = reader.base[name] ?? null;
  }
  return {
    values,
    set,
    hidden,
    hiddenSections,
    hiddenTexts: off(shownTexts),
    hiddenWidgets: off(shownWidgets),
    required,
    locked,
  };
}

/**
 * What the conditional rules of these screens make of the values. A value that a rule sets can
 * meet the condition of another, so the rules are read until nothing changes any more.
 */
export function wizardState(
  screens: readonly WizardScreen[],
  typed: Readonly<Record<string, FieldValue | undefined>>,
  reader: WizardReader,
): WizardState {
  const start = { ...reader.base };
  for (const [name, value] of Object.entries(typed)) if (value !== undefined) start[name] = value;
  let state = pass(screens, typed, start, reader);
  for (let round = 0; round < 10; round++) {
    const next = pass(screens, typed, state.values, reader);
    const settled = same(next.values, state.values);
    state = next;
    if (settled) break;
  }
  return state;
}

export type ButtonState = "shown" | "disabled" | "hidden";

/** Whether this person may press a button with these values. */
export function buttonState(
  { visibility }: Pick<WizardButton, "visibility">,
  values: RecordData["fields"],
  reader: WizardReader,
): ButtonState {
  const { profiles, mode, criteria } = visibility;
  if (profiles.length && !profiles.includes(reader.profileId)) return "hidden";
  if (mode === "show" || !criteria || !met(criteria as RuleCriteria, values, reader))
    return "shown";
  return mode === "hide" ? "hidden" : "disabled";
}

export interface WizardWay {
  /** From the home screen to the one with the save button. */
  screens: WizardScreen[];
  /** The buttons on the way, the save button last. */
  buttons: WizardButton[];
}

/** The way to a save button; undefined when it saves nothing or cannot be reached. */
export function wayTo(definition: WizardDefinition, buttonId: string): WizardWay | undefined {
  const path = wizardPath(definition);
  const end = path.findIndex(({ buttons }) =>
    buttons.some(({ id, save }) => save && id === buttonId),
  );
  if (end < 0) return undefined;
  const screens = path.slice(0, end + 1);
  return {
    screens,
    buttons: screens.flatMap(({ buttons }, index) =>
      buttons.filter((button) => (index === end ? button.id === buttonId : button.link !== null)),
    ),
  };
}

/** Fields on the way, with those that are written together with them. */
export function wizardReadableValues(
  allowed: ReadonlySet<string>,
  fields: readonly FieldDefinition[],
  values: Readonly<Record<string, FieldValue>>,
  hidden: ReadonlySet<string>,
): Record<string, FieldValue> {
  return Object.fromEntries(
    fields.flatMap(({ apiName, masked }) =>
      !masked && allowed.has(apiName) && !hidden.has(apiName) && Object.hasOwn(values, apiName)
        ? [[apiName, values[apiName] ?? null]]
        : [],
    ),
  );
}

export const wayFields = (
  screens: readonly WizardScreen[],
  companions: Readonly<Record<string, readonly string[]>>,
): Set<string> =>
  new Set(screens.flatMap(screenFields).flatMap((name) => [name, ...(companions[name] ?? [])]));
