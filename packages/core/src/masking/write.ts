import { errorText, ValidationError } from "../errors";
import type { FieldValue, RecordInput } from "../records/contract";
import { type FieldMask, isBlank, looksMasked } from "./model";

/** What a writer sees of a value it does not know cannot be stored in its place. */
export const maskedValueText = errorText(
  "maskedValue",
  "Clear the masked value and enter the whole new one.",
);

/**
 * What somebody sends, without the masks they were shown. An update leaves such a field as it is
 * and a copy takes the value of its source. Anything else with a mask in it is refused, because it
 * would replace a real value by asterisks.
 */
export function withoutMasks(
  input: RecordInput,
  masks: ReadonlyMap<string, FieldMask>,
  source?: { fields: Readonly<Record<string, FieldValue>>; mode: "update" | "clone" },
): RecordInput {
  let kept: Record<string, FieldValue> | undefined;
  for (const [name, { type }] of masks) {
    if (!Object.hasOwn(input, name) || !looksMasked(type, input[name])) continue;
    const value = source?.fields[name];
    if (value === undefined || isBlank(value))
      throw new ValidationError({ [name]: [maskedValueText] });
    kept ??= { ...input } as Record<string, FieldValue>;
    if (source?.mode === "clone") kept[name] = value;
    else delete kept[name];
  }
  return kept ?? input;
}
