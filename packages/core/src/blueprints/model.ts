import { z } from "zod";
import {
  actionItemSchema,
  automationModuleSchema,
  criteriaSchema,
  isRuleWritable,
} from "../automation/model";
import type { FieldDefinition, FieldValue } from "../records/contract";
import { PIPELINE_FIELD } from "../records/pipelines";

/**
 * A blueprint is a process a record moves through: the values of one pick list are its states,
 * and only its transitions may move a record from one state to the next. This file is shared with
 * the browser.
 */
export const BLUEPRINT_LIMITS = {
  perModule: 200,
  transitions: 300,
  duringItems: 50,
  name: 120,
  transitionName: 50,
} as const;

const id = z.string().min(1).max(64);
const stateValue = z.string().max(255);
const place = z.number().finite().min(-10_000).max(20_000);

/** Who may take a transition. */
export const ownerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("record_owner") }),
  z.object({ kind: z.enum(["user", "role", "group"]), id }),
]);

/** What a person fills in or reads while taking a transition, in this order. */
export const duringItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("field"),
    id,
    field: z.string().min(1).max(100),
    required: z.boolean(),
    /** The value must meet these conditions; the message says so when it does not. */
    validation: z
      .object({ criteria: criteriaSchema, message: z.string().trim().min(1).max(255) })
      .nullable(),
  }),
  z.object({ kind: z.literal("message"), id, text: z.string().trim().min(1).max(2000) }),
  z.object({ kind: z.literal("note"), id, required: z.boolean() }),
  z.object({ kind: z.literal("attachment"), id, required: z.boolean() }),
  z.object({ kind: z.literal("widget"), id, widget: z.uuid() }),
  /** A kiosk to go through on this record before the transition is taken. */
  z.object({ kind: z.literal("kiosk"), id, kiosk: z.uuid(), required: z.boolean() }),
  z.object({
    kind: z.literal("checklist"),
    id,
    title: z.string().trim().min(1).max(255),
    required: z.boolean(),
    options: z
      .array(z.object({ id, label: z.string().trim().min(1).max(255) }))
      .min(1)
      .max(50),
  }),
]);

export const transitionSchema = z.object({
  id,
  name: z.string().trim().min(1).max(BLUEPRINT_LIMITS.transitionName),
  color: z.enum(["blue", "green", "orange", "red", "purple", "gray"]),
  description: z.string().trim().max(1000),
  /** A common transition starts from several states; `fromAll` means every other state. */
  common: z.boolean(),
  fromAll: z.boolean(),
  from: z.array(stateValue).max(200),
  to: stateValue,
  x: place,
  y: place,
  before: z.object({
    owners: z.array(ownerSchema).max(50),
    criteria: criteriaSchema.nullable(),
  }),
  during: z.array(duringItemSchema).max(BLUEPRINT_LIMITS.duringItems),
  after: z.array(actionItemSchema).max(15),
});

export const definitionSchema = z.object({
  /** Null takes every record of the module. */
  criteria: criteriaSchema.nullable(),
  /** The next transition opens as soon as one is done; half-filled forms are not kept. */
  continuous: z.boolean(),
  states: z.array(z.object({ value: stateValue, x: place, y: place })).max(200),
  transitions: z.array(transitionSchema).max(BLUEPRINT_LIMITS.transitions),
});

export const headSchema = z.object({
  name: z.string().trim().min(1).max(BLUEPRINT_LIMITS.name),
  description: z.string().trim().max(1000),
});

export const createSchema = headSchema.extend({
  module: automationModuleSchema,
  field: z.string().min(1).max(100),
  /** For the stage of deals: the pipeline whose deals the blueprint takes. */
  pipeline: z.string().min(1).max(120).optional(),
  criteria: criteriaSchema.nullable(),
  continuous: z.boolean(),
});

export type TransitionOwner = z.infer<typeof ownerSchema>;
export type DuringItem = z.infer<typeof duringItemSchema>;
export type BlueprintTransition = z.infer<typeof transitionSchema>;
export type BlueprintDefinition = z.infer<typeof definitionSchema>;
export type BlueprintHead = z.infer<typeof headSchema>;
export type CreateBlueprintInput = z.infer<typeof createSchema>;
export type TransitionColor = BlueprintTransition["color"];

/** The version records follow; a draft beside it changes nothing for them. */
export interface PublishedDefinition extends BlueprintDefinition {
  version: number;
  publishedAt: string;
}

export interface StoredBlueprint extends BlueprintHead {
  id: string;
  module: string;
  layoutId: string;
  /** API name of the pick list whose values are the states. */
  field: string;
  /** Stored name of the pipeline whose deals it takes; only for the stage of deals. */
  pipeline?: string;
  /** Off: no new record enters. Records already inside finish unless they were taken out. */
  enabled: boolean;
  position: number;
  /** Records an administrator took out: they do not enter again by themselves. */
  excluded?: readonly string[];
  /** A deleted stock sample; kept so that it does not come back. */
  removed?: true;
  draft: BlueprintDefinition | null;
  published: PublishedDefinition | null;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

/** What somebody typed into a transition's form without finishing it. */
export interface TransitionDraft {
  values: Readonly<Record<string, FieldValue>>;
  note: string;
  ticked: readonly string[];
  savedBy: string;
  savedAt: string;
}

/** A record's place in a process, stored under `module:recordId`. The state is the field's value. */
export interface BlueprintMembership {
  module: string;
  recordId: string;
  blueprintId: string;
  enteredAt: string;
  /** When the record came into its present state. */
  since: string;
  /** By transition id. */
  drafts?: Readonly<Record<string, TransitionDraft>>;
}

export const membershipKey = (module: string, recordId: string) => `${module}:${recordId}`;

/** The state behind a stored value: no value and the "-None-" choice are the same state. */
export const stateOf = (value: unknown): string =>
  typeof value === "string" && value !== "-None-" ? value : "";

/** Whether a transition starts from this state. "All states" leaves out the one it leads to. */
export const startsFrom = (
  transition: Pick<BlueprintTransition, "fromAll" | "from" | "to">,
  state: string,
): boolean => (transition.fromAll ? transition.to !== state : transition.from.includes(state));

export const transitionsFrom = (
  definition: BlueprintDefinition,
  state: string,
): BlueprintTransition[] =>
  definition.states.some(({ value }) => value === state)
    ? definition.transitions.filter((transition) => startsFrom(transition, state))
    : [];

/** Pick lists of a module that can be a process: one value, editable on the record form. */
export const isProcessField = (field: FieldDefinition): boolean =>
  field.dataType === "picklist" &&
  isRuleWritable(field) &&
  Boolean(field.picklist?.length) &&
  // A pipeline is the place of a process, not one of its states.
  (field.custom || field.apiName !== PIPELINE_FIELD);

/** Fields that can be asked for in a transition; the state itself is moved by the process. */
export const isDuringField = (field: FieldDefinition, processField: string): boolean =>
  field.apiName !== processField &&
  isRuleWritable(field) &&
  !["Tag", "Currency", "Exchange_Rate"].includes(field.apiName);

/** The values of a pick list as states, "no value" first. */
export const processStates = (field: FieldDefinition): { value: string; label: string }[] => {
  const options = (field.picklist ?? []).map(({ storedValue, displayValue }) => ({
    value: stateOf(storedValue),
    label: displayValue,
  }));
  const none = options.find(({ value }) => value === "") ?? { value: "", label: "-None-" };
  return [none, ...options.filter(({ value }) => value !== "")];
};

export const emptyDefinition = (
  criteria: BlueprintDefinition["criteria"] = null,
  continuous = false,
): BlueprintDefinition => ({ criteria, continuous, states: [], transitions: [] });

/** One event of a record's way through a process, kept in the record's history. */
export type BlueprintEventAction = "entered" | "transition" | "moved" | "completed" | "left";
