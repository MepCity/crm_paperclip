import { createHash } from "node:crypto";

/**
 * Secrets inside configuration items (ADR 0043). Before an item leaves its organization, or is
 * compared, every secret in it is replaced by a mark. A mark depends on a random `salt` of its own
 * use, so it tells nothing about the secret but stays the same as long as the secret does.
 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

const PREFIX = "hidden-value-";
const MARK = /hidden-value-[0-9a-f]{32}/;
export const hasMark = (value: unknown): boolean => MARK.test(JSON.stringify(value) ?? "");

const markOf = (salt: string, secret: string) =>
  MARK.test(secret)
    ? secret
    : `${PREFIX}${createHash("sha256").update(`${salt}\n${secret}`).digest("hex").slice(0, 32)}`;

const SECRET_NAME =
  /(^|[^a-z])(key|token|secret|password|passwd|pass|pwd|auth|signature|sig|sas|credential|bearer|jwt)s?([^a-z]|$)|api_?key|access_?token|client_?secret/i;
/** `apiKey`, `api-key`, `API_KEY` and `api%5Fkey` alike. */
const isSecretName = (name: string) =>
  SECRET_NAME.test(
    name
      .replace(/%([0-7][0-9a-f])/gi, (_, code: string) =>
        String.fromCharCode(Number.parseInt(code, 16)),
      )
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2"),
  );

/** The key in the address of a function that somebody runs in a cloud is called `code`. */
const isSecretParameter = (name: string) => isSecretName(name) || /^code$/i.test(name);

type Swap = (secret: string) => string;

/** The address of a webhook is a secret as a whole: many services put the key into the path. */
function wholeAddress(value: string, swap: Swap): string {
  const [, origin = "", rest = ""] = /^(https?:\/\/[^/?#]*)(.*)$/is.exec(value) ?? [];
  if (!origin || MARK.test(value)) return value;
  // A user name or password in front of the host never travels either.
  const host = origin.replace(/\/\/[^@/]*@/, "//");
  if (!rest || rest === "/") return `${host}${rest}`;
  return `${host}/${swap(value)}`;
}

/** Any other address keeps its path; only parameters that sound like a secret are replaced. */
function addressParameters(value: string, swap: Swap): string {
  if (!/^https?:\/\//i.test(value)) return value;
  return value
    .replace(/^(https?:\/\/)[^@/?#]*@/i, "$1")
    .replace(/([?&#;])([^=&#;]+)=([^&#;]+)/g, (all, before: string, name: string, held: string) => {
      // Merge fields such as ${Leads.Email} are no secrets.
      if (!isSecretParameter(name) || /^(\$|%24)/.test(held)) return all;
      return `${before}${name}=${swap(held)}`;
    });
}

/** The links of an e-mail stand inside its text. */
const addressesInside = (html: string, swap: Swap): string =>
  html.replace(/https?:\/\/[^\s"'<>]+/gi, (address) => addressParameters(address, swap));

const isObject = (value: Json): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function walk(value: Json, swap: Swap): Json {
  if (typeof value === "string") return addressParameters(value, swap);
  if (Array.isArray(value)) return value.map((item) => walk(item, swap));
  if (!isObject(value)) return value;
  if (value.kind === "webhook" && typeof value.url === "string") {
    const { url, parameters, ...rest } = value;
    return {
      ...(walk(rest, swap) as JsonObject),
      url: wholeAddress(url, swap),
      ...(parameters === undefined
        ? {}
        : {
            parameters: Array.isArray(parameters)
              ? parameters.map((one) =>
                  isObject(one) && typeof one.value === "string" && one.value
                    ? { ...one, value: swap(one.value) }
                    : one,
                )
              : parameters,
          }),
    };
  }
  const { name, value: held } = value;
  // A parameter of its own, such as those of a web tab.
  if (typeof name === "string" && typeof held === "string" && held && isSecretName(name))
    return { ...value, value: /^(\$|%24)/.test(held) ? held : swap(held) };
  // A fixed argument of a function action whose name indicates a secret.
  if (
    typeof name === "string" &&
    isSecretName(name) &&
    value.from !== undefined &&
    isObject(value.from) &&
    value.from.kind === "value" &&
    typeof value.from.value === "string" &&
    value.from.value
  )
    return {
      ...value,
      from: {
        ...value.from,
        value: /^(\$|%24)/.test(value.from.value) ? value.from.value : swap(value.from.value),
      },
    };
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === "body_html" && typeof item === "string"
        ? addressesInside(item, swap)
        : walk(item, swap),
    ]),
  );
}

/** The value without its secrets. Marks in it stay as they are. */
export const marked = <T extends Json>(value: T, salt: string): T =>
  walk(value, (secret) => markOf(salt, secret)) as T;

/** What each mark of the values stands for; only ever kept in memory while an item is written. */
export function secretsBehind(values: Iterable<Json>, salt: string): Map<string, string> {
  const known = new Map<string, string>();
  for (const value of values)
    walk(value, (secret) => {
      const mark = markOf(salt, secret);
      if (mark !== secret) known.set(mark, secret);
      return mark;
    });
  return known;
}

/** Puts back what is known. A whole address was marked behind its host. */
export function unmarked<T extends Json>(value: T, known: ReadonlyMap<string, string>): T {
  const restore = (item: Json): Json => {
    if (typeof item === "string") {
      const mark = MARK.exec(item)?.[0];
      if (!mark) return item;
      const address = /^https?:\/\/[^/?#]*\/hidden-value-[0-9a-f]{32}$/i.test(item);
      const secret = known.get(mark);
      if (address) return secret && /^https?:\/\//i.test(secret) ? secret : item;
      // A whole address inside a longer text would be a wrong one.
      if (secret && /^https?:\/\//i.test(secret) && item !== mark) return item;
      return item.replace(new RegExp(MARK, "g"), (one) => known.get(one) ?? one);
    }
    if (Array.isArray(item)) return item.map(restore);
    if (isObject(item))
      return Object.fromEntries(Object.entries(item).map(([key, one]) => [key, restore(one)]));
    return item;
  };
  return restore(value) as T;
}
