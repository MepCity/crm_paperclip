import { z } from "zod";

/** Mail merge (ADR 0052): a template filled with one or many records. Also used in the browser. */
export const MERGE_OUTPUTS = ["pdf", "zip"] as const;
export type MergeOutput = (typeof MERGE_OUTPUTS)[number];
export type MergeStatus = "queued" | "running" | "ready" | "failed";
export type MergeProblem = "empty" | "too_large" | "not_allowed" | "failed";

/** Records of one merge. */
export const MERGE_MAX_RECORDS = 500;
/** A person waits for this many; a longer merge goes on in the background. */
export const MERGE_INLINE_RECORDS = 10;
export const MERGE_MAX_BYTES = 100_000_000;
/** Merges of one person that may be under way at the same time. */
export const MERGE_MAX_OPEN = 3;
/** Hours a finished file can be fetched. */
export const MERGE_HOURS = 24;

export const mergeInputSchema = z.object({
  module: z.string().min(1).max(100),
  templateId: z.uuid(),
  recordIds: z
    .array(z.string().min(1).max(100))
    .min(1)
    .max(MERGE_MAX_RECORDS)
    .transform((ids) => [...new Set(ids)]),
  output: z.enum(MERGE_OUTPUTS).default("pdf"),
  attach: z.boolean().default(false),
});
export type MergeInput = z.infer<typeof mergeInputSchema>;

export interface DocumentMerge {
  id: string;
  module: string;
  status: MergeStatus;
  output: MergeOutput;
  total: number;
  /** Records that were looked at, also those that were left out. */
  done: number;
  /** Records the person cannot see, or that may not leave the application. */
  skipped: number;
  /** Records that got their document as an attachment. */
  attached: number;
  fileName: string | null;
  size: number | null;
  problem: MergeProblem | null;
}
