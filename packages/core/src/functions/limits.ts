import { FUNCTION_RECORD_PAGE_SIZE } from "../records/contract";
import type { RunSource } from "./model";

/** Limits of a run started anywhere except by a schedule (ADR 0032). */
export const FUNCTION_LIMITS = {
  /** Computing time; waiting for records is not counted. */
  computeMs: 10_000,
  totalMs: 30_000,
  memoryBytes: 64 * 1024 * 1024,
  stackBytes: 256 * 1024,
  logBytes: 64 * 1024,
  logLines: 1_000,
  resultBytes: 64 * 1024,
  argumentBytes: 64 * 1024,
  codeBytes: 100 * 1024,
  /** Requests shared by the entire run, including writes and calls to other functions. */
  calls: 5_000,
  requestBytes: 256 * 1024,
  answerBytes: 4 * 1024 * 1024,
  /** Default page size, and maximum available to a function. */
  perPage: 100,
  maxPerPage: FUNCTION_RECORD_PAGE_SIZE,
  callDepth: 10,
} as const;
export type FunctionLimits = { readonly [K in keyof typeof FUNCTION_LIMITS]: number };

export const SCHEDULE_FUNCTION_LIMITS = {
  ...FUNCTION_LIMITS,
  totalMs: 15 * 60_000,
  computeMs: 120_000,
  calls: 100_000,
  memoryBytes: 128 * 1024 * 1024,
} as const;

export const functionLimits = (source: RunSource): FunctionLimits =>
  source === "schedule" ? SCHEDULE_FUNCTION_LIMITS : FUNCTION_LIMITS;

/** Days a call stays in the history and in the analysis. */
export const FUNCTION_KEEP_DAYS = 90;

/** Runs one list shows at most, the newest. */
export const FUNCTION_RUNS_LISTED = 200;
