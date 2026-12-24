import type { FunctionCategory, RunSource } from "./model";

export const FUNCTION_PERIODS = ["last24", "last7", "last30", "last90"] as const;
export type FunctionPeriod = (typeof FUNCTION_PERIODS)[number];
export const functionPeriod = (value: unknown): FunctionPeriod =>
  FUNCTION_PERIODS.find((known) => known === value) ?? "last24";

export interface CallCount {
  done: number;
  failed: number;
  /** Still waiting or running. */
  open: number;
}
export const TOP_FUNCTIONS = 10;
export interface FunctionUsage {
  period: FunctionPeriod;
  /** One bar of the chart each, also without calls: hours of a day, else days. */
  times: (CallCount & { from: string; to: string })[];
  categories: (CallCount & { category: FunctionCategory })[];
  sources: (CallCount & { source: RunSource })[];
  total: CallCount;
  /** The modules whose records functions were run for, and the functions called most. */
  modules: (CallCount & { module: string })[];
  functions: (CallCount & { id: string; name: string })[];
}
