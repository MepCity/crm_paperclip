import type { Named } from "@/modules/automation-rules/types";

export type { Named };
/** A stored query as the builder needs it: its parameters and the names of its columns. */
export interface StoredQueryChoice {
  apiName: string;
  name: string;
  params: readonly string[];
  columns: readonly string[];
}
