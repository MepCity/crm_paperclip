/**
 * The fields of a JSON submission body. Anything but one JSON object, such as `null`, a list or a
 * number, is no submission at all.
 */
export function submittedJsonFields(rawText: string): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return undefined;
  }
  return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : undefined;
}
