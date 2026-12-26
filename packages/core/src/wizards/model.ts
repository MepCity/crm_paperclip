import { z } from "zod";
import {
  AUTOMATION_MODULES,
  actionSchema,
  criteriaSchema,
  fieldUpdateValueSchema,
} from "../automation/model";
import { argumentsInput } from "../custom-actions/argument-model";
import { isMadeModule, type MadeModuleName } from "../records/made-modules";

/**
 * A wizard splits the long form of a module into screens joined by buttons. Its definition says
 * what each screen asks and which button leads where; the record itself is written like any other,
 * with every rule of the normal form. This file is shared with the browser.
 */
export const WIZARD_LIMITS = {
  perModule: 50,
  screens: 50,
  sections: 10,
  texts: 5,
  queries: 3,
  functions: 15,
  buttons: 10,
  rules: 25,
  sectionItems: 100,
  name: 100,
} as const;

/** Activities have a form of their own kind, with series and reminders; they stay out. */
export const WIZARD_MODULES = AUTOMATION_MODULES.filter(
  (module) => !["Tasks", "Events", "Calls"].includes(module),
);
export type WizardModule = (typeof WIZARD_MODULES)[number] | MadeModuleName;
/** Whether a module can have wizards; that the organization has it, its record service says. */
export const isWizardModule = (module: string): module is WizardModule =>
  (WIZARD_MODULES as readonly string[]).includes(module) || isMadeModule(module);

const id = z.string().min(1).max(64);
const fieldName = z.string().min(1).max(100);
const title = (max: number) => z.string().trim().max(max);
const place = z.number().finite().min(0).max(20_000);
const ids = z.array(id).max(200);
const names = z.array(fieldName).max(200);

/** A condition can also ask for a linked record, or for the person who fills the wizard in. */
const conditionRow = criteriaSchema.shape.rows.element;
const conditionSchema = criteriaSchema.extend({
  rows: z
    .array(
      conditionRow.extend({
        value: z.union([
          conditionRow.shape.value,
          z.strictObject({
            id: z.string().min(1).max(64),
            module: z.string().min(1).max(100),
            name: z.string().max(1000).optional(),
          }),
          z.strictObject({ token: z.literal("CURRENTUSER") }),
        ]),
      }),
    )
    .min(1)
    .max(25),
});

const parameterBinding = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), text: z.string().max(10_000) }),
  z.strictObject({ kind: z.literal("field"), field: fieldName }),
]);
const itemSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("field"), id, field: fieldName }),
  z.strictObject({ kind: z.literal("text"), id, text: title(2000).min(1) }),
  z.strictObject({ kind: z.literal("widget"), id, widgetId: z.uuid() }),
  z.strictObject({
    kind: z.literal("query"),
    id,
    queryId: z.uuid(),
    parameters: z
      .record(z.string().min(1).max(100), parameterBinding)
      .refine((params) => Object.keys(params).length <= 25),
  }),
]);

const sectionSchema = z.strictObject({
  id,
  title: title(100),
  columns: z.union([z.literal(1), z.literal(2)]),
  items: z.array(itemSchema).max(WIZARD_LIMITS.sectionItems),
});

export const wizardFunctionSchema = z.strictObject({
  functionId: z.uuid().nullable(),
  functionArguments: argumentsInput,
});
export type WizardFunction = z.infer<typeof wizardFunctionSchema>;

const buttonSchema = z.strictObject({
  id,
  name: title(50).min(1),
  /** The screen it opens; null for a button that saves. */
  link: id.nullable(),
  save: z.boolean(),
  /** A save button can first show everything that was entered. */
  summary: z.enum(["never", "create", "edit", "always"]),
  /** Shown once the record is saved; `${Field}` stands for a value of the record. */
  message: title(1000),
  visibility: z.strictObject({
    /** Nobody named means every profile. */
    profiles: ids,
    mode: z.enum(["show", "hide", "disable"]),
    /** When the button is hidden or disabled. */
    criteria: conditionSchema.nullable(),
  }),
  style: z.strictObject({
    shape: z.enum(["normal", "curved", "round"]),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
  }),
  /** What follows the save; the same actions as those of a workflow rule. */
  actions: z.array(actionSchema).max(15),
  functionCall: wizardFunctionSchema.optional(),
  customActions: z.array(wizardFunctionSchema).max(WIZARD_LIMITS.functions).optional(),
});

const ruleSchema = z.strictObject({
  id,
  on: z.enum(["create_or_edit", "create", "edit"]),
  criteria: conditionSchema,
  /** Hidden unless a rule that names them is met. */
  showFields: names,
  showSections: ids,
  showTexts: ids,
  showWidgets: ids.optional(),
  requireFields: names,
  setValues: z.array(z.strictObject({ field: fieldName, value: fieldUpdateValueSchema })).max(50),
  lockFields: names,
  /** Profiles that may still change the locked fields. */
  lockExcept: ids,
});

const screenSchema = z.strictObject({
  id,
  name: title(100).min(1),
  /** Heading of the step in the progress bar; neighbours with the same one share a step. */
  segment: title(100),
  x: place,
  y: place,
  /** The way the Tab key takes through two columns. */
  tabOrder: z.enum(["across", "down"]),
  sections: z.array(sectionSchema).max(WIZARD_LIMITS.sections),
  buttons: z.array(buttonSchema).max(WIZARD_LIMITS.buttons),
  rules: z.array(ruleSchema).max(WIZARD_LIMITS.rules),
});

export const definitionSchema = z.strictObject({
  /** The screen a wizard opens with. */
  home: z.string().max(64),
  screens: z.array(screenSchema).max(WIZARD_LIMITS.screens),
});

export const wizardInputSchema = z.strictObject({
  name: title(WIZARD_LIMITS.name).min(1),
  module: z.string().refine(isWizardModule),
  layoutId: z.string().min(1).max(200),
  /** Nobody named means every profile. */
  profiles: ids,
  definition: definitionSchema,
});

export type WizardItem = z.infer<typeof itemSchema>;
export type WizardSection = z.infer<typeof sectionSchema>;
export type WizardButton = z.infer<typeof buttonSchema>;
export type WizardRule = z.infer<typeof ruleSchema>;
export type WizardScreen = z.infer<typeof screenSchema>;
export type WizardDefinition = z.infer<typeof definitionSchema>;
export type WizardInput = z.infer<typeof wizardInputSchema>;
export type WizardAction = WizardButton["actions"][number];

export interface Wizard extends WizardInput {
  id: string;
  enabled: boolean;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

/** The actions a save button can carry; functions use the same calls as record buttons. */
export const WIZARD_ACTIONS = [
  "email",
  "webhook",
] as const satisfies readonly WizardAction["kind"][];

export const BUTTON_COLORS = {
  white: "#ffffff",
  red: "#d64545",
  blue: "#2c66dd",
  green: "#2e8b57",
  orange: "#d9822b",
  gray: "#6b7280",
} as const;

export const newId = (): string => crypto.randomUUID();

export const newButton = (name: string, rest: Partial<WizardButton> = {}): WizardButton => ({
  id: newId(),
  name,
  link: null,
  save: false,
  summary: "never",
  message: "",
  visibility: { profiles: [], mode: "show", criteria: null },
  style: { shape: "curved", color: BUTTON_COLORS.blue },
  actions: [],
  ...rest,
});

export const newRule = (): WizardRule => ({
  id: newId(),
  on: "create_or_edit",
  criteria: { rows: [], pattern: "" },
  showFields: [],
  showSections: [],
  showTexts: [],
  requireFields: [],
  setValues: [],
  lockFields: [],
  lockExcept: [],
});

export const newSection = (title: string, fields: readonly string[] = []): WizardSection => ({
  id: newId(),
  title,
  columns: 2,
  items: fields.map((field) => ({ kind: "field", id: newId(), field })),
});

export const newScreen = (
  name: string,
  at: { x: number; y: number },
  sections: WizardSection[] = [],
): WizardScreen => ({
  id: newId(),
  name,
  segment: name,
  ...at,
  tabOrder: "across",
  sections,
  buttons: [],
  rules: [],
});

export const screenItems = (screen: WizardScreen): WizardItem[] =>
  screen.sections.flatMap(({ items }) => items);
export const screenFields = (screen: WizardScreen): string[] =>
  screenItems(screen).flatMap((item) => (item.kind === "field" ? [item.field] : []));

/** The screen a screen leads to; the first linking button counts, a second one is refused. */
export const nextScreen = (
  definition: WizardDefinition,
  screen: WizardScreen,
): WizardScreen | undefined => {
  const link = screen.buttons.find((button) => button.link)?.link;
  return definition.screens.find((other) => other.id === link);
};

/** The screens in the order they are walked, from the home screen on; a loop ends the walk. */
export function wizardPath(definition: WizardDefinition): WizardScreen[] {
  const path: WizardScreen[] = [];
  let screen = definition.screens.find(({ id }) => id === definition.home);
  while (screen && !path.includes(screen)) {
    path.push(screen);
    screen = nextScreen(definition, screen);
  }
  return path;
}

/** The steps of the progress bar: neighbouring screens with one heading are one step. */
export function wizardSegments(
  definition: WizardDefinition,
): { title: string; screens: string[] }[] {
  const segments: { title: string; screens: string[] }[] = [];
  for (const { id, name, segment } of wizardPath(definition)) {
    const title = segment || name;
    const last = segments.at(-1);
    if (last?.title === title) last.screens.push(id);
    else segments.push({ title, screens: [id] });
  }
  return segments;
}

/** One screen for every section of a layout, joined one after the other; the last one saves. */
export function wizardFromSections(
  sections: readonly { title: string; fields: readonly string[] }[],
  texts: { next: string; save: string; screen: (number: number) => string },
): WizardDefinition {
  const screens = sections
    .filter(({ fields }) => fields.length)
    .map(({ title, fields }, index) =>
      newScreen(title || texts.screen(index + 1), { x: 40 + index * 280, y: 60 }, [
        newSection(title, fields),
      ]),
    );
  screens.forEach((screen, index) => {
    const next = screens[index + 1];
    screen.buttons.push(
      next ? newButton(texts.next, { link: next.id }) : newButton(texts.save, { save: true }),
    );
  });
  return { home: screens[0]?.id ?? "", screens };
}
