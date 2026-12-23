import { z } from "zod";
import { QUERY_LIMITS } from "./language";

export * from "./language";

export const queryInputSchema = z.object({
  name: z.string().trim().min(1, "required").max(100),
  apiName: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,49}$/),
  description: z.string().trim().max(1000).default(""),
  text: z.string().trim().min(1, "required").max(QUERY_LIMITS.text),
});
export type QueryInput = z.input<typeof queryInputSchema>;

export interface StoredQuery {
  id: string;
  name: string;
  apiName: string;
  description: string;
  text: string;
  revision: number;
  updatedAt: string;
  updatedBy: string;
}
