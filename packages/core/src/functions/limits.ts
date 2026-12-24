/** What one run of a function may use (ADR 0032). The editor shows these numbers. */
export const FUNCTION_LIMITS = {
  /** Computing time; waiting for records is not counted. */
  computeMs: 5_000,
  totalMs: 30_000,
  memoryBytes: 32 * 1024 * 1024,
  stackBytes: 256 * 1024,
  logBytes: 64 * 1024,
  logLines: 1_000,
  resultBytes: 64 * 1024,
  argumentBytes: 64 * 1024,
  codeBytes: 100 * 1024,
  /** Record requests of one run, and how many of them may write. */
  calls: 100,
  writes: 50,
  requestBytes: 256 * 1024,
  answerBytes: 1024 * 1024,
  /** Records one search returns at most. */
  perPage: 100,
} as const;
export type FunctionLimits = { readonly [K in keyof typeof FUNCTION_LIMITS]: number };

/** Days a call stays in the history and in the analysis. */
export const FUNCTION_KEEP_DAYS = 90;

/** Runs one list shows at most, the newest. */
export const FUNCTION_RUNS_LISTED = 200;
