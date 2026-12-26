import { z } from "zod";
import { FUNCTION_LIMITS } from "./limits";
import { endSchema, repeatSchema } from "./recurrence";

export const FUNCTION_CATEGORIES = ["standalone", "automation", "schedule", "button"] as const;
export type FunctionCategory = (typeof FUNCTION_CATEGORIES)[number];
/** Categories of functions a kiosk action may run. */
export const kioskFunction = (category: unknown): boolean =>
  category === "standalone" || category === "button";
export const ARGUMENT_TYPES = ["string", "number", "boolean", "map", "list", "record"] as const;
export type ArgumentType = (typeof ARGUMENT_TYPES)[number];
export const MAX_ARGUMENTS = 20;

/** Words that cannot name an argument of a function. */
const RESERVED = new Set(
  `arguments await break case catch class const continue crm context console debugger default delete do
  else enum eval export extends false finally for function if implements import in instanceof interface
  let log new null package private protected public return static super switch this throw true try
  typeof undefined var void while with yield`.split(/\s+/),
);
const identifier = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/);
const jsonSize = (value: unknown) => new TextEncoder().encode(JSON.stringify(value) ?? "").length;

export interface FunctionArgument {
  name: string;
  type: ArgumentType;
  /** Used when a caller gives no value; null is "no value". */
  value: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a value fits an argument; null, "no value", always does. */
export function fitsArgument(type: ArgumentType, value: unknown): boolean {
  if (value === null) return true;
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "list":
      return Array.isArray(value);
    case "map":
      return isObject(value);
    case "record":
      return isObject(value) && typeof value.module === "string" && typeof value.id === "string";
  }
}

const argumentSchema = z
  .object({
    name: identifier.max(50).refine((name) => !RESERVED.has(name), "reserved"),
    type: z.enum(ARGUMENT_TYPES),
    value: z.json().default(null),
  })
  .refine(({ type, value }) => fitsArgument(type, value), { path: ["value"], message: "type" });

export const functionInputSchema = z.object({
  name: z.string().trim().min(1, "required").max(100),
  apiName: identifier.max(50),
  description: z.string().trim().max(1000),
  category: z.enum(FUNCTION_CATEGORIES),
});
export const functionCodeSchema = z.object({
  code: z.string().refine((code) => jsonSize(code) <= FUNCTION_LIMITS.codeBytes, "too_long"),
  arguments: z
    .array(argumentSchema)
    .max(MAX_ARGUMENTS)
    .refine((list) => new Set(list.map(({ name }) => name)).size === list.length, "duplicate"),
});
export type FunctionInput = z.infer<typeof functionInputSchema>;
export type FunctionCode = z.infer<typeof functionCodeSchema>;

export const RUN_SOURCES = [
  "test",
  "schedule",
  "automation",
  "button",
  "circuit",
  "kiosk",
] as const;
export type RunSource = (typeof RUN_SOURCES)[number];
export type FunctionRunStatus = "queued" | "running" | "done" | "failed";
/** Why a run ended before its function did; the interface has a sentence for each. */
export const RUN_REASONS = [
  "syntax_error",
  "script_error",
  "time_limit",
  "memory_limit",
  "depth_limit",
  "output_limit",
  "call_limit",
  "never_ended",
  "no_access",
  "interrupted",
  /** Taken back before it began, with the circuit that wanted it. */
  "cancelled",
  "engine_error",
] as const;
export type FunctionRunReason = (typeof RUN_REASONS)[number];

export interface FunctionRunSummary {
  id: string;
  functionId: string;
  functionName: string;
  version: number | null;
  source: RunSource;
  scheduleId: string | null;
  scheduleName: string | null;
  status: FunctionRunStatus;
  reason: FunctionRunReason | null;
  /** What the code threw, as it was thrown. */
  message: string | null;
  line: number | null;
  /** With whose rights it ran. */
  userId: string;
  record: { module: string; id: string } | null;
  createdAt: string;
  finishedAt: string | null;
  computeMs: number | null;
  /** Whether this failed run was started again; that happens once. */
  retried: boolean;
}
export interface FunctionRun extends FunctionRunSummary {
  /** Values whose names say that they are secret are left out. */
  arguments: Record<string, unknown>;
  log: string[];
  result: unknown;
  calls: number;
  writes: number;
}
export interface FunctionUse {
  kind: "schedule" | "workflow" | "action" | "circuit" | "button" | "kiosk";
  id: string;
  name: string;
  /** The module a button belongs to. */
  module?: string;
}
export interface FunctionSummary extends FunctionInput {
  id: string;
  version: number;
  revision: number;
  updatedAt: string;
  updatedBy: string;
  lastRun: { at: string; status: FunctionRunStatus } | null;
  /** Whether a schedule, a workflow rule, a saved action, a circuit, a button or a kiosk names it. */
  used: boolean;
}
export interface StoredFunction extends FunctionInput, FunctionCode {
  id: string;
  version: number;
  revision: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}
export interface FunctionVersion {
  version: number;
  savedAt: string;
  savedBy: string;
  restoredFrom: number | null;
}

export const scheduleInputSchema = z.object({
  name: z.string().trim().min(1, "required").max(100),
  description: z.string().trim().max(1000),
  functionId: z.uuid(),
  startDate: z.iso.date(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  repeat: repeatSchema,
  end: endSchema,
  active: z.boolean(),
});
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;
export interface StoredSchedule extends ScheduleInput {
  id: string;
  revision: number;
  functionName: string;
  /** The administrator it runs for: whoever saved it or switched it on last. */
  ownerId: string;
  nextRunAt: string | null;
  lastRun: { at: string; status: FunctionRunStatus } | null;
  /** All its runs have been made. */
  finished: boolean;
  updatedAt: string;
}

/** Argument names whose values are never stored with a run. */
const SECRET =
  /pass(word|phrase)?|pwd|secret|token|credential|api_?key|private_?key|^key$|authori[sz]ation|sifre|parola|gizli|anahtar/i;
export const isSecretName = (name: string): boolean => SECRET.test(name);
export const HIDDEN = "•••";
