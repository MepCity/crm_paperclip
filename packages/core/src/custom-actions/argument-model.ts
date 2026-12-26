import { z } from "zod";
import { MAX_ARGUMENTS } from "../functions/model";

/** What an argument of a function starts with when its button is pressed. */
export type ArgumentFrom =
  | { kind: "value"; value: unknown }
  /** A field of the record or form; `id` is the id. Of several records, the values of all. */
  | { kind: "field"; field: string }
  | { kind: "record" };
export interface ButtonArgument {
  name: string;
  from: ArgumentFrom;
}

export const argumentsInput = z
  .array(
    z.strictObject({
      name: z.string().min(1).max(50),
      from: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("value"), value: z.json() }),
        z.strictObject({ kind: z.literal("field"), field: z.string().min(1).max(100) }),
        z.strictObject({ kind: z.literal("record") }),
      ]),
    }),
  )
  .max(MAX_ARGUMENTS)
  .refine((list) => new Set(list.map(({ name }) => name)).size === list.length);
