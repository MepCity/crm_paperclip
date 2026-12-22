import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { FieldDefinition, FieldValue, RecordData, RecordInput } from "../contract";
import { isRestrictedId, RESTRICTED_NAME, RESTRICTED_PREFIX } from "../restricted";

type Ref = { module: string; id: string };

// Shared by every bundle of one server process, so a token read by one request opens in the next.
const holder = globalThis as { crmRestrictedKey?: Buffer };
function key(): Buffer {
  const secret = process.env.APP_SECRET;
  if (secret) return createHmac("sha256", secret).update("restricted-refs").digest();
  holder.crmRestrictedKey ??= randomBytes(32);
  return holder.crmRestrictedKey;
}

/** Deterministic per organisation and target, so equal links still compare equal. */
function seal(orgId: string, ref: Ref): string {
  const plain = Buffer.from(`${ref.module}\0${ref.id}`);
  const iv = createHmac("sha256", key())
    .update(`${orgId}\0`)
    .update(plain)
    .digest()
    .subarray(0, 12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(orgId));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return RESTRICTED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

function open(orgId: string, token: string): Ref | undefined {
  try {
    const data = Buffer.from(token.slice(RESTRICTED_PREFIX.length), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12))
      .setAAD(Buffer.from(orgId))
      .setAuthTag(data.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
    const [module, id] = plain.toString().split("\0");
    return module && id ? { module, id } : undefined;
  } catch {
    return undefined;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Fields that can hold a reference. Everything else is opaque data and is left alone. */
export function referenceFieldNames(fields: readonly FieldDefinition[]): ReadonlySet<string> {
  return new Set(
    fields
      .filter(
        (field) =>
          field.dataType === "lookup" ||
          field.dataType === "multi_module_lookup" ||
          field.dataType === "subform" ||
          field.apiName === "Participants",
      )
      .map((field) => field.apiName),
  );
}

/** Participant entries (meetings) name a Lead or Contact without the lookup shape. */
const PARTICIPANT_MODULE: Readonly<Record<string, string>> = { lead: "Leads", contact: "Contacts" };

function targetOf(value: Record<string, unknown>): Ref | undefined {
  if (typeof value.id !== "string") return undefined;
  const module =
    typeof value.module === "string" ? value.module : PARTICIPANT_MODULE[String(value.type ?? "")];
  return module ? { module, id: value.id } : undefined;
}

/**
 * Masks every reference (lookups, line-item rows, participants) to a record `hidden` reports.
 * `hidden` is an in-memory check, so a page of records costs no extra reads.
 */
export function maskRestrictedRefs(
  orgId: string,
  record: RecordData,
  names: ReadonlySet<string>,
  hidden: (module: string, id: string) => boolean,
): RecordData {
  const mask = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      const next = value.map(mask);
      return next.some((item, index) => item !== value[index]) ? next : value;
    }
    if (!isObject(value)) return value;
    const ref = targetOf(value);
    if (ref && hidden(ref.module, ref.id)) {
      const id = seal(orgId, ref);
      return typeof value.module === "string"
        ? { module: ref.module, id, name: RESTRICTED_NAME }
        : { type: value.type, id, name: RESTRICTED_NAME, email: null };
    }
    let changed = false;
    const entries = Object.entries(value).map(([name, item]) => {
      const next = mask(item);
      changed ||= next !== item;
      return [name, next] as const;
    });
    return changed ? Object.fromEntries(entries) : value;
  };
  let changed = false;
  const fields = Object.fromEntries(
    Object.entries(record.fields).map(([name, value]) => {
      const next = names.has(name) ? mask(value) : value;
      changed ||= next !== value;
      return [name, next] as const;
    }),
  ) as RecordData["fields"];
  return changed ? { ...record, fields } : record;
}

/**
 * Turns tokens in a write back into the real references. A field that still points where it
 * did keeps its stored value untouched. `kept` lists `module:id` links the writer was shown
 * masked, which the "can you read the target" check must let through.
 */
export function restoreRestrictedRefs(
  orgId: string,
  input: RecordInput,
  names: ReadonlySet<string>,
  stored: Readonly<Record<string, FieldValue>> | undefined,
  lookup: (module: string, id: string) => { name: string; email: string | null } | undefined,
): { input: RecordInput; kept: ReadonlySet<string> } {
  const kept = new Set<string>();
  const restore = (value: unknown, before: unknown): unknown => {
    if (Array.isArray(value)) {
      const rows = Array.isArray(before) ? before : [];
      const next = value.map((item, index) => restore(item, rows[index]));
      return next.some((item, index) => item !== value[index]) ? next : value;
    }
    if (!isObject(value)) return value;
    if (isRestrictedId(value.id)) {
      const ref = open(orgId, value.id as string);
      if (!ref) return value;
      kept.add(`${ref.module}:${ref.id}`);
      if (isObject(before) && targetOf(before)?.id === ref.id) return before;
      const target = lookup(ref.module, ref.id);
      return "type" in value
        ? { type: value.type, id: ref.id, name: target?.name ?? "", email: target?.email ?? null }
        : { module: ref.module, id: ref.id, ...(target ? { name: target.name } : {}) };
    }
    let changed = false;
    const entries = Object.entries(value).map(([name, item]) => {
      const next = restore(item, isObject(before) ? before[name] : undefined);
      changed ||= next !== item;
      return [name, next] as const;
    });
    return changed ? Object.fromEntries(entries) : value;
  };
  let changed = false;
  const entries = Object.entries(input).map(([name, value]) => {
    const next = names.has(name) ? restore(value, stored?.[name]) : value;
    changed ||= next !== value;
    return [name, next] as const;
  });
  return { input: changed ? (Object.fromEntries(entries) as RecordInput) : input, kept };
}
