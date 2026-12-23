import { errorText, ValidationError } from "@crm/core/errors";

/** Refuses input that nothing would read: whoever sent it would take the answer for a success. */
export function refuseIgnored(names: readonly string[]): void {
  if (!names.length) return;
  const fields = names.join(", ");
  throw new ValidationError(
    Object.fromEntries(names.map((name) => [name, ["Unknown field."]])),
    errorText("unknownInput", `This call does not take: ${fields}.`, { fields }),
  );
}

export function onlyKeys<Body extends Record<string, unknown>>(
  body: Body,
  allowed: readonly string[],
): Body {
  refuseIgnored(Object.keys(body).filter((key) => !allowed.includes(key)));
  return body;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What was sent and is missing in what a schema made of it, as `steps.0.name`. */
export function ignoredKeys(sent: unknown, read: unknown, path = ""): string[] {
  const inside = (key: string | number) => (path ? `${path}.${key}` : String(key));
  if (Array.isArray(sent) && Array.isArray(read) && sent.length === read.length)
    return sent.flatMap((item, index) => ignoredKeys(item, read[index], inside(index)));
  if (!isObject(sent) || !isObject(read)) return [];
  return Object.entries(sent).flatMap(([key, value]) =>
    key in read ? ignoredKeys(value, read[key], inside(key)) : [inside(key)],
  );
}
