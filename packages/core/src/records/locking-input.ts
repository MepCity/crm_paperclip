import { z } from "zod";
import { criteriaSchema } from "../customization/schema";
import { parseInput } from "../errors";
import { LOCK_ACTIONS, type LockingInput } from "./locking";

const ids = z.array(z.string().min(1).max(200)).max(1000);
const lockingInput = z.strictObject({
  manual: z.boolean(),
  automatic: z.boolean(),
  rules: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(200).optional(),
        name: z.string(),
        criteria: criteriaSchema,
      }),
    )
    .max(100),
  exemptProfiles: ids,
  restrictedActions: z.array(z.enum(LOCK_ACTIONS)),
  editableFields: ids,
  applyToExisting: z.boolean().optional(),
});

/** A configuration as a request sends it; the service checks what it means. */
export function parseLockingInput(value: unknown): LockingInput {
  const { applyToExisting, rules, ...rest } = parseInput(lockingInput, value);
  return {
    ...rest,
    rules: rules.map(({ id, ...rule }) => (id ? { id, ...rule } : rule)),
    ...(applyToExisting ? { applyToExisting } : {}),
  };
}
