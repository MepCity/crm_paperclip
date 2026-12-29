import { z } from "zod";
import { actionSchema, isRuleWritable, type RuleAction } from "../automation/model";
import type { MassMailSkip } from "../mass-mail/model";
import type { FieldDefinition } from "../records/contract";
import { isMadeModule } from "../records/made-modules";

/** Modules whose records macros run on. */
export const hasMacros = (module: string): boolean =>
  ["Leads", "Contacts", "Deals"].includes(module) || isMadeModule(module);

/** Actions of one macro, per kind. */
export const MACRO_LIMITS = { email: 1, field_update: 3, create_task: 3 } as const;
/** Records of one run. */
export const MACRO_RECORDS = 500;
/** How long the results of a run are kept. */
export const MACRO_RUN_DAYS = 90;

export type MacroRecordAction =
  | Extract<RuleAction, { kind: "field_update" }>
  | (Omit<Extract<RuleAction, { kind: "create_task" }>, "dueUnit"> & {
      dueUnit?: "days" | "months";
    });
export type MacroAction = { kind: "email"; templateId: string } | MacroRecordAction;

/** The kinds in the order they are done. */
const ORDER: readonly MacroAction["kind"][] = ["email", "field_update", "create_task"];
const recordAction = actionSchema.refine(
  (action): action is MacroRecordAction =>
    action.kind === "field_update" ||
    (action.kind === "create_task" && action.dueUnit !== "business_days"),
);
export const macroActionSchema: z.ZodType<MacroAction> = z.union([
  z.strictObject({ kind: z.literal("email"), templateId: z.uuid() }),
  recordAction,
]);

const oneLine = (max: number) =>
  z
    .string()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a name is one line.
    .transform((value) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim())
    .pipe(z.string().min(1).max(max));
export const MACRO_VISIBILITIES = ["private", "shared", "public"] as const;
export type MacroVisibility = (typeof MACRO_VISIBILITIES)[number];
export type MacroShare = { type: "user" | "role" | "group"; id: string };

export const macroInputSchema = z
  .strictObject({
    name: oneLine(120),
    description: z.string().trim().max(1000).default(""),
    actions: z
      .array(macroActionSchema)
      .min(1)
      .refine((actions) =>
        ORDER.every(
          (kind) => actions.filter((action) => action.kind === kind).length <= MACRO_LIMITS[kind],
        ),
      )
      .refine((actions) => {
        const fields = actions.flatMap((action) =>
          action.kind === "field_update" ? [action.field] : [],
        );
        return new Set(fields).size === fields.length;
      })
      .transform((actions) =>
        [...actions].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)),
      ),
    visibility: z.enum(MACRO_VISIBILITIES).default("private"),
    shares: z
      .array(z.strictObject({ type: z.enum(["user", "role", "group"]), id: z.uuid() }))
      .max(200)
      .default([]),
  })
  .refine(({ visibility, shares }) => visibility !== "shared" || shares.length > 0, {
    path: ["shares"],
  });
export type MacroInput = z.output<typeof macroInputSchema>;

/** A field a macro may set: one that mass update offers and a rule can write. */
export const isMacroField = (field: FieldDefinition): boolean =>
  field.massUpdate === true && isRuleWritable(field);

/** Why an action was not done; the interface has a sentence for each. */
export type MacroReason =
  /** Nothing to do: the record has the value already. */
  | "already_set"
  | Exclude<MassMailSkip, "refused">
  /** The runner's rights do not cover the record, the field, or the kind of action at all. */
  | "no_edit"
  | "no_field"
  | "not_allowed"
  /** The runner's profile sends no e-mail from the module. */
  | "no_send"
  /** What the action names is not there any more. */
  | "field_gone"
  | "template_gone"
  | "owner_gone"
  | "no_mailbox"
  | "default_sender_unavailable"
  /** A sandbox sends nothing. */
  | "sandbox"
  /** The value does not fit the record: a rule of the module or of its layout refuses it. */
  | "refused"
  | "error";
export interface MacroResult {
  state: "done" | "refused";
  reason?: MacroReason;
}
export type MacroRunStatus = "queued" | "running" | "done" | "stopped";
export type MacroStop = "person" | "not_a_member" | "module_closed" | "failed";

export interface Macro {
  id: string;
  module: string;
  name: string;
  description: string;
  actions: MacroAction[];
  visibility: MacroVisibility;
  createdBy: string;
  createdAt: string;
  modifiedAt: string;
}
export interface MacroRun {
  id: string;
  macroId: string | null;
  macroName: string;
  module: string;
  actions: MacroAction[];
  runBy: string;
  lentBy: string;
  status: MacroRunStatus;
  stopReason: MacroStop | null;
  /** `createdAt` as the database has it, for the permission to send. */
  requestedAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  counts: {
    total: number;
    waiting: number;
    /** Every action was done. */
    done: number;
    /** At least one action was not done. */
    withProblems: number;
  };
}
/** What became of the message of a done e-mail action. */
export type MacroMailState = "sent" | "queued" | "not_sent";
export interface MacroRunRecord {
  position: number;
  /** Null once the person was erased. */
  recordId: string | null;
  settled: boolean;
  results: (MacroResult | null)[];
  mail: { state: MacroMailState; reason: string | null } | null;
}
