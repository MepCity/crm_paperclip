import { z } from "zod";

/**
 * Shows clients a short form of a nested schema, because the list of tools stands in the context of
 * a model all the time. What comes in is then checked against the schema itself, whose refusal names
 * the place and what is wrong there.
 */
export const brief = <Output>(schema: z.ZodType<Output>, shown: z.ZodType, description: string) =>
  shown
    .transform((value, context): Output => {
      const checked = schema.safeParse(value);
      if (checked.success) return checked.data;
      for (const issue of checked.error.issues)
        context.addIssue({ ...issue } as Parameters<typeof context.addIssue>[0]);
      return z.NEVER;
    })
    .describe(description);
