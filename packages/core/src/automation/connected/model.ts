import { z } from "zod";
import type { FieldDefinition } from "../../records/contract";
import { actionItemSchema, criteriaSchema, isRuleWritable, type RuleAction } from "../model";

/** As the reference allows in its largest editions. */
export const CONNECTED_LIMITS = {
  workflows: 10,
  modules: 15,
  triggers: 10,
  creates: 3,
  updates: 5,
  notifications: 3,
  /** Records one action changes at most. */
  records: 100,
} as const;

const fieldName = z.string().min(1).max(100);
const moduleName = z.string().min(1).max(100);

/** Where the value of a field comes from. */
const valueSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("value"), value: z.json() }),
  /** A field of the record that started the trigger. */
  z.object({ kind: z.literal("field"), field: fieldName }),
  /** That record itself, for a lookup. */
  z.object({ kind: z.literal("record") }),
]);
const fieldValues = z.array(z.object({ field: fieldName, from: valueSource })).max(50);

export const createRecordSchema = z.object({
  kind: z.literal("create_record"),
  module: moduleName,
  values: fieldValues,
});
export const updateRecordsSchema = z.object({
  kind: z.literal("update_records"),
  module: moduleName,
  /** `current` is the record that started the trigger. */
  target: z.enum(["all", "current", "selected"]),
  /** Which of the connected records, for `selected`. */
  criteria: criteriaSchema.nullable(),
  values: fieldValues.min(1),
});

/** Saved actions and actions of their own that tell people something. */
export const NOTIFY_KINDS = ["email", "notification"] as const satisfies RuleAction["kind"][];

export const connectedActionSchema = z.discriminatedUnion("kind", [
  createRecordSchema,
  updateRecordsSchema,
  ...actionItemSchema.options,
]);

export const connectedTriggerSchema = z.object({
  id: z.uuid(),
  on: z.enum(["create", "edit", "create_or_edit", "field"]),
  /** The field that must have changed, for `field`. */
  field: fieldName.nullable(),
  criteria: criteriaSchema.nullable(),
  /** Conditions on the connected records of other modules. */
  others: z
    .array(
      z.object({ module: moduleName, match: z.enum(["any", "all"]), criteria: criteriaSchema }),
    )
    .max(CONNECTED_LIMITS.modules),
  actions: z
    .array(connectedActionSchema)
    .max(CONNECTED_LIMITS.creates + CONNECTED_LIMITS.updates + CONNECTED_LIMITS.notifications),
});

/** The first module is the primary one. */
export const connectedDefinitionSchema = z.object({
  modules: z
    .array(
      z.object({
        module: moduleName,
        x: z.number().int().min(0).max(20_000),
        y: z.number().int().min(0).max(20_000),
        triggers: z.array(connectedTriggerSchema).max(CONNECTED_LIMITS.triggers),
      }),
    )
    .min(1)
    .max(CONNECTED_LIMITS.modules),
});

export const connectedHeadSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
});

export type ValueSource = z.infer<typeof valueSource>;
export type FieldValueRow = z.infer<typeof fieldValues>[number];
export type CreateRecordAction = z.infer<typeof createRecordSchema>;
export type UpdateRecordsAction = z.infer<typeof updateRecordsSchema>;
export type ConnectedAction = z.infer<typeof connectedActionSchema>;
export type ConnectedTrigger = z.infer<typeof connectedTriggerSchema>;
export type ConnectedDefinition = z.infer<typeof connectedDefinitionSchema>;
export type ConnectedModule = ConnectedDefinition["modules"][number];
export type ConnectedHead = z.infer<typeof connectedHeadSchema>;

export interface ConnectedWorkflow extends ConnectedHead {
  id: string;
  revision: number;
  /** The primary module. */
  module: string;
  active: boolean;
  draft: ConnectedDefinition | null;
  published: ConnectedDefinition | null;
  publishedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export const connectedStatus = ({
  published,
  active,
}: Pick<ConnectedWorkflow, "published" | "active">): "draft" | "active" | "inactive" =>
  !published ? "draft" : active ? "active" : "inactive";

export const emptyConnected = (module: string): ConnectedDefinition => ({
  modules: [{ module, x: 40, y: 60, triggers: [] }],
});

/** The path step of a run: what it creates belongs to the same group. */
const STEP = "connected:";
export const connectedStep = (workflowId: string, groupId: string) =>
  `${STEP}${workflowId}:${groupId}`;
export const readStep = (step: string | undefined): { workflow: string; group: string } | null => {
  const [workflow, group] = step?.startsWith(STEP) ? step.slice(STEP.length).split(":") : [];
  return workflow && group ? { workflow, group } : null;
};

const TEXT = ["text", "textarea", "email", "phone", "website"];
const PLAIN = [...TEXT, "picklist", "integer", "bigint", "autonumber"];

const LOOKUPS = ["lookup", "multi_module_lookup"];

/** Lookups an action may set: those of a rule, and the module's own to one record. */
export const isConnectable = (field: FieldDefinition): boolean =>
  isRuleWritable(field) ||
  (LOOKUPS.includes(field.dataType) &&
    !field.readOnly &&
    field.views.edit &&
    !field.acceptsJsonArray);

/** Whether a field can take what another one holds without guessing. */
export function fitsField(target: FieldDefinition, source: FieldDefinition): boolean {
  if (TEXT.includes(target.dataType)) return PLAIN.includes(source.dataType);
  if (target.dataType === "lookup")
    return source.dataType === "lookup" && source.lookup?.module === target.lookup?.module;
  return target.dataType === source.dataType;
}
export const pointsTo = (field: FieldDefinition, module: string): boolean =>
  LOOKUPS.includes(field.dataType) &&
  (field.lookup?.module === module || (field.lookup?.modules?.includes(module) ?? false));
