import { z } from "zod";
import { parseInput } from "../errors";
import { type RecordShareInput, SHARE_KINDS, SHARE_LEVELS } from "./record-shares";

const revision = z.string().max(100).nullable();
const level = z.enum(SHARE_LEVELS);
const shareInput = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("private"),
    revision,
    members: z
      .array(
        z.strictObject({
          kind: z.enum(SHARE_KINDS),
          id: z.string().min(1).max(200),
          level,
          related: z.boolean(),
        }),
      )
      .max(100),
  }),
  z.strictObject({ type: z.literal("public"), revision, level }),
]);

/** A share as a request sends it; the service checks who may give it to whom. */
export const parseShareInput = (value: unknown): RecordShareInput => parseInput(shareInput, value);
