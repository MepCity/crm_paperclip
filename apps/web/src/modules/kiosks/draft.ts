import {
  isKioskWritable,
  type KioskAction,
  type KioskButton,
  type KioskDefinition,
  type KioskElement,
  type KioskItem,
  outletsOf,
  withOutlet,
} from "@crm/core/kiosks/model";
import type { FieldDefinition } from "@crm/core/records";
import { freePlace } from "@/components/flow/layout";

const boxOf = (element: KioskElement) => ({ ...element, outlets: outletsOf(element) });

/** The next free id of a kind: `input3` after `input2`. Ids appear in texts, so they are short. */
export function nextId(definition: KioskDefinition, prefix: string): string {
  const taken = definition.elements.flatMap((element) => [
    element.id,
    ...(element.kind === "screen"
      ? [...element.items.map(({ id }) => id), ...element.buttons.map(({ id }) => id)]
      : []),
    ...(element.kind === "decision" ? element.branches.map(({ id }) => id) : []),
  ]);
  const numbers = taken.flatMap((id) => {
    const match = /^([a-z]+)(\d+)$/.exec(id);
    return match?.[1] === prefix ? [Number(match[2])] : [];
  });
  return `${prefix}${Math.max(0, ...numbers) + 1}`;
}

export type ElementKind = KioskElement["kind"];
export type ItemKind = KioskItem["kind"];

export const replaceElement = (
  definition: KioskDefinition,
  next: KioskElement,
): KioskDefinition => ({
  ...definition,
  elements: definition.elements.map((element) => (element.id === next.id ? next : element)),
});

export const connect = (
  definition: KioskDefinition,
  from: string,
  outlet: string,
  to: string | null,
): KioskDefinition => {
  const element = definition.elements.find(({ id }) => id === from);
  return element ? replaceElement(definition, withOutlet(element, outlet, to)) : definition;
};

/** Texts a new part begins with, in the language of the builder. */
export interface NewTexts {
  name: (count: number) => string;
  button: string;
  branch: string;
}

function emptyElement(
  definition: KioskDefinition,
  kind: ElementKind,
  texts: NewTexts,
): KioskElement {
  const id = nextId(definition, kind);
  const names = new Set(definition.elements.map(({ name }) => name));
  let count = 1;
  while (names.has(texts.name(count))) count++;
  const base = { id, name: texts.name(count), x: 0, y: 0 };
  switch (kind) {
    case "screen":
      return {
        ...base,
        kind,
        items: [],
        buttons: [{ ...newButton(definition, texts.button), style: "primary" }],
      };
    case "decision":
      return {
        ...base,
        kind,
        branches: [
          { id: nextId(definition, "branch"), label: texts.branch, criteria: null, next: null },
        ],
        otherwise: null,
      };
    case "action":
      return {
        ...base,
        kind,
        action: { kind: "note", target: "current", title: "", text: "" },
        next: null,
        failure: null,
      };
    case "loop":
      return { ...base, kind, times: { kind: "fixed", count: 2 }, body: null, next: null };
  }
}

export const newButton = (definition: KioskDefinition, label: string): KioskButton => ({
  id: nextId(definition, "button"),
  label,
  style: "secondary",
  next: null,
});

/**
 * Adds an element. It follows the selected one when that still has a line that leads nowhere;
 * inside a loop it leads back to it, so that the rounds are complete from the start.
 */
export function addElement(
  definition: KioskDefinition,
  kind: ElementKind,
  texts: NewTexts,
  after: string | null,
): { definition: KioskDefinition; id: string } {
  const from = definition.elements.find(({ id }) => id === after);
  let element = {
    ...emptyElement(definition, kind, texts),
    ...freePlace(definition.elements.map(boxOf), from),
  };
  const outlet = from && outletsOf(from).find(({ to }) => !to);
  if (from?.kind === "loop" && outlet?.id === "body") {
    const [first] = outletsOf(element).slice(-1);
    if (first) element = withOutlet(element, first.id, from.id) as typeof element;
  }
  const added: KioskDefinition = {
    start: definition.start ?? element.id,
    elements: [...definition.elements, element],
  };
  return {
    id: element.id,
    definition: from && outlet ? connect(added, from.id, outlet.id, element.id) : added,
  };
}

export function removeElement(definition: KioskDefinition, id: string): KioskDefinition {
  const elements = definition.elements
    .filter((element) => element.id !== id)
    .map((element) =>
      outletsOf(element).reduce(
        (next, outlet) => (outlet.to === id ? withOutlet(next, outlet.id, null) : next),
        element,
      ),
    );
  return {
    start: definition.start === id ? (elements[0]?.id ?? null) : definition.start,
    elements,
  };
}

export function newItem(definition: KioskDefinition, kind: ItemKind, label: string): KioskItem {
  switch (kind) {
    case "text":
      return { kind, id: nextId(definition, "text"), text: "" };
    case "input":
      return {
        kind,
        id: nextId(definition, "input"),
        label,
        type: "text",
        required: false,
        readOnly: false,
        tooltip: "",
        options: [],
        value: null,
      };
    case "details":
      return { kind, id: nextId(definition, "details"), of: "current", fields: [] };
    case "records":
      return {
        kind,
        id: nextId(definition, "records"),
        label,
        module: "Leads",
        criteria: null,
        columns: [],
        choose: "one",
        required: false,
      };
  }
}

/** What the list of actions calls them; a new activity is a new record of its module. */
export const ACTION_KINDS = [
  "update",
  "owner",
  "add_tags",
  "remove_tags",
  "note",
  "task",
  "meeting",
  "call",
  "create",
  "form",
  "webhook",
  "function",
  "convert",
  "open_record",
  "open_link",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
/** Shown with a reason, not to be chosen. */
export const LATER_ACTIONS = ["email"] as const;

const ACTIVITIES = { task: "Tasks", meeting: "Events", call: "Calls" } as const;
export function actionKindOf(action: KioskAction): ActionKind {
  if (action.kind !== "create") return action.kind;
  if (action.module === "Tasks") return "task";
  if (action.module === "Events") return "meeting";
  return action.module === "Calls" ? "call" : "create";
}

/** Rows for the fields a new record cannot do without. */
export const requiredRows = (fields: readonly FieldDefinition[]) =>
  fields
    .filter(
      (field) =>
        field.required &&
        isKioskWritable(field) &&
        field.dataType !== "ownerlookup" &&
        field.defaultValue === undefined,
    )
    .map(({ apiName }) => ({ field: apiName, value: { kind: "fixed" as const, value: null } }));

export function newAction(
  kind: ActionKind,
  target: string,
  fieldsOf: (module: string) => readonly FieldDefinition[],
): KioskAction {
  switch (kind) {
    case "update":
      return { kind, target, fields: [] };
    case "owner":
      return { kind, target, to: { kind: "ref", ref: "user.id" } };
    case "add_tags":
    case "remove_tags":
      return { kind, target, tags: [] };
    case "note":
      return { kind, target, title: "", text: "" };
    case "task":
    case "meeting":
    case "call": {
      const module = ACTIVITIES[kind];
      return { kind: "create", module, fields: requiredRows(fieldsOf(module)), parent: target };
    }
    case "create":
      return { kind, module: "Leads", fields: requiredRows(fieldsOf("Leads")), parent: null };
    case "form":
      return { kind, module: "Leads", fields: [] };
    case "webhook":
      return { kind, method: "POST", url: "", values: [] };
    case "function":
      return { kind, functionId: "", arguments: [], wait: false };
    case "convert":
      return { kind, target, owner: null, deal: null };
    case "open_record":
      return { kind, target };
    case "open_link":
      return { kind, label: "", url: "https://" };
  }
}
