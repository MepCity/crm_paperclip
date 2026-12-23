/**
 * Text form of one stored value. Plain JSON stays plain JSON, so rows remain readable in SQL;
 * a value jsonb cannot carry unchanged becomes `{"$crm": <type>, "v": ...}`.
 */
const TAG = "$crm";
/** U+0000 and unpaired surrogates, which jsonb refuses. */
const unstorable = (value: string) => value.includes("\0") || /\p{Surrogate}/u.test(value);

function plain(value: unknown): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return unstorable(value) ? tagged("text", utf16(value)) : value;
  if (typeof value === "number")
    return Number.isFinite(value) && !Object.is(value, -0)
      ? value
      : tagged("number", Object.is(value, -0) ? "-0" : String(value));
  if (typeof value === "bigint") return tagged("bigint", String(value));
  if (value === undefined) return tagged("undefined", null);
  if (Array.isArray(value)) return Array.from(value, plain);
  if (value instanceof Date)
    return tagged("date", Number.isNaN(value.getTime()) ? null : value.toISOString());
  if (value instanceof Map)
    return tagged(
      "map",
      [...value].map(([key, item]) => [plain(key), plain(item)]),
    );
  if (value instanceof Set) return tagged("set", [...value].map(plain));
  if (value instanceof Uint8Array) return tagged("bytes", Buffer.from(value).toString("base64"));
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype === Object.prototype || prototype === null) {
      const entries = Object.entries(value).map(([key, item]) => [key, plain(item)] as const);
      return Object.hasOwn(value, TAG) || entries.some(([key]) => unstorable(key))
        ? tagged(
            "object",
            entries.map(([key, item]) => [plain(key), item]),
          )
        : Object.fromEntries(entries);
    }
  }
  // Refusing keeps the write out of memory too; storing something else would corrupt it later.
  throw new Error("Record state holds a value that cannot be stored.");
}
const tagged = (type: string, v: unknown) => ({ [TAG]: type, v });
const utf16 = (value: string) => Buffer.from(value, "utf16le").toString("base64");

export function encodeValue(value: unknown): string {
  return JSON.stringify(plain(value));
}

/**
 * The same text as `encodeValue`, with a pause offered between the items of a long list: the
 * event of an import carries every record that it wrote.
 */
export function* encodeSteps(value: unknown): Generator<undefined, string> {
  const long = (item: unknown) => Array.isArray(item) && item.length > 100;
  if (
    value === null ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    !Object.values(value).some(long) ||
    Object.keys(value).some((key) => key === TAG || unstorable(key))
  )
    return encodeValue(value);
  const parts: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    let text: string;
    if (Array.isArray(item) && long(item)) {
      const items: string[] = [];
      for (const one of item) {
        items.push(encodeValue(one));
        yield;
      }
      text = `[${items.join(",")}]`;
    } else text = encodeValue(item);
    parts.push(`${JSON.stringify(key)}:${text}`);
  }
  return `{${parts.join(",")}}`;
}

type Pairs = [unknown, unknown][];
/** Reverses `encodeValue`, from the already parsed JSON. */
export function decodeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(decodeValue);
  const source = value as Record<string, unknown>;
  if (!Object.hasOwn(source, TAG))
    return Object.fromEntries(
      Object.entries(source).map(([key, item]) => [key, decodeValue(item)]),
    );
  const v = source.v;
  switch (source[TAG]) {
    case "text":
      return Buffer.from(String(v), "base64").toString("utf16le");
    case "number":
      return Number(v);
    case "bigint":
      return BigInt(String(v));
    case "undefined":
      return undefined;
    case "date":
      return new Date(v === null ? Number.NaN : String(v));
    case "map":
      return new Map((v as Pairs).map(([key, item]) => [decodeValue(key), decodeValue(item)]));
    case "set":
      return new Set((v as unknown[]).map(decodeValue));
    case "bytes":
      return new Uint8Array(Buffer.from(String(v), "base64"));
    case "object":
      return Object.fromEntries(
        (v as Pairs).map(([key, item]) => [decodeValue(key), decodeValue(item)]),
      );
    default:
      throw new Error("Stored record state has an unknown value type.");
  }
}
