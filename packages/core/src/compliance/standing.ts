import { sql } from "drizzle-orm";
import { isoOrNull, rowsOf } from "../approvals/shared";
import { errorText, RecordLockedError, ValidationError } from "../errors";
import { optedOutAddresses } from "../mail/opt-out";
import type { RecordData } from "../records/contract";
import { peopleIn, personIn, recordStoreOf } from "../records/fixture/people";
import { isJsonObject } from "../records/json";
import {
  MAIL_OPTED_OUT,
  PROCESSING_STOPPED,
  type RecordRestrictions,
} from "../records/restrictions";
import { sameValue } from "../records/same-value";
import { systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  type Basis,
  type ComplianceSettings,
  type ContactChannel,
  forbidden,
  type Restriction,
  type Standing,
  type StoredConsent,
} from "./model";
import { complianceSettings, governing, holdsPeople, peopleModules } from "./settings";
import { subjectOf } from "./subject";

export const listOf = (values: readonly string[]) =>
  sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

const NOTHING: Omit<Standing, "consent"> = { basis: "not_applicable", note: "", stopped: null };

/** The basis and lock of the records of one module that have any. */
export async function readBases(
  tx: Transaction,
  orgId: string,
  module: string,
  ids?: readonly string[],
): Promise<Map<string, Omit<Standing, "consent">>> {
  const rows = rowsOf(
    await tx.execute(sql`SELECT record_id, basis, note, stopped_at, stopped_by
      FROM compliance_records WHERE organization_id = ${orgId} AND module = ${module}
      ${ids ? sql`AND record_id IN ${listOf(ids)}` : sql``}`),
  );
  return new Map(
    rows.map((row) => {
      const at = isoOrNull(row.stopped_at);
      return [
        String(row.record_id),
        {
          basis: row.basis as Basis,
          note: String(row.note),
          stopped: at ? { at, by: String(row.stopped_by) } : null,
        },
      ];
    }),
  );
}

export async function readConsents(
  tx: Transaction,
  orgId: string,
  subjects?: readonly string[],
): Promise<Map<string, StoredConsent>> {
  const rows = rowsOf(
    await tx.execute(sql`SELECT subject, status, expires_at, given_on::text AS given_on, method,
        channels FROM compliance_consents WHERE organization_id = ${orgId}
      ${subjects ? sql`AND subject IN ${listOf(subjects)}` : sql``}`),
  );
  return new Map(
    rows.map((row) => [
      String(row.subject),
      {
        status: row.status as StoredConsent["status"],
        expiresAt: isoOrNull(row.expires_at),
        givenOn: row.given_on === null ? null : String(row.given_on),
        method: row.method === null ? null : String(row.method),
        channels: row.channels as ContactChannel[],
      },
    ]),
  );
}

export const standingOf = (
  base: Omit<Standing, "consent"> | undefined,
  consent: StoredConsent | undefined,
): Standing => ({ ...(base ?? NOTHING), consent: consent ?? null });

/**
 * The records that `action` is forbidden with at this moment, by module. `only` asks for some
 * records of one module. Reads no record while nothing can be forbidden.
 */
export async function heldRecords(
  ctx: OrgContext,
  settings: ComplianceSettings,
  action: Restriction,
  only?: { module: string; ids: readonly string[] },
): Promise<Map<string, Set<string>>> {
  const held = new Map<string, Set<string>>();
  const modules = only
    ? settings.modules.filter((module) => module === only.module)
    : settings.modules;
  if (!settings.enabled || !modules.length || only?.ids.length === 0) return held;
  const { without, restricted } = settings.consent;
  const needsConsent = without === "stop" || (without === "restrict" && restricted[action]);
  // Copied records keep their id, so what production knows of a person holds for the copy.
  const home = await governing(ctx);
  const bases = await withOrg(home, async (tx) => {
    const found: [string, Awaited<ReturnType<typeof readBases>>][] = [];
    for (const module of modules)
      found.push([module, await readBases(tx, home.orgId, module, only?.ids)]);
    return found;
  });
  const asked = new Map<string, string[]>();
  for (const [module, records] of bases) {
    const stopped = [...records].flatMap(([id, base]) => (base.stopped ? [id] : []));
    if (stopped.length) held.set(module, new Set(stopped));
    const open = [...records].flatMap(([id, base]) =>
      needsConsent && !base.stopped && base.basis === "consent" ? [id] : [],
    );
    if (open.length) asked.set(module, open);
  }
  if (!asked.size) return held;
  const store = await recordStoreOf(ctx);
  const people = (await peopleModules(ctx, [...asked.keys()])).flatMap((entry) =>
    (asked.get(entry.module) ?? []).flatMap((id) => {
      const person = personIn(store, entry, id);
      return person ? [{ module: entry.module, id, subject: subjectOf(home.orgId, person) }] : [];
    }),
  );
  const consents = await withOrg(home, (tx) =>
    readConsents(tx, home.orgId, [...new Set(people.map(({ subject }) => subject))]),
  );
  const now = new Date();
  for (const { module, id, subject } of people) {
    const base = bases.find(([name]) => name === module)?.[1].get(id);
    if (!forbidden(settings, standingOf(base, consents.get(subject)), now)[action]) continue;
    const ids = held.get(module);
    if (ids) ids.add(id);
    else held.set(module, new Set([id]));
  }
  return held;
}

const idOf = (value: unknown): string | null =>
  isJsonObject(value) && typeof value.id === "string"
    ? value.id
    : typeof value === "string"
      ? value
      : null;

/** The person of a call: the contact, otherwise the record it belongs to. */
const calledPeople = ({ fields }: RecordData): string[] =>
  [idOf(fields.Who_Id), idOf(fields.What_Id)].filter((id) => id !== null);

/** Changes that say nothing about the person: who looks after the call, and its labels. */
const KEEPS_CALL = new Set(["Owner", "Tag", "Modified_By", "Modified_Time"]);

/** Whether a write is one more step of a call with somebody in `held`. */
function callsSomebody(
  held: ReadonlySet<string>,
  record: RecordData,
  previous: RecordData | undefined,
): boolean {
  if (!calledPeople(record).some((id) => held.has(id))) return false;
  if (!previous) return true;
  const names = new Set([...Object.keys(record.fields), ...Object.keys(previous.fields)]);
  return [...names].some(
    (name) =>
      !KEEPS_CALL.has(name) &&
      !sameValue(record.fields[name] ?? null, previous.fields[name] ?? null),
  );
}

/**
 * The rules of the area on every way a record is written or a message is sent (ADR 0042). The
 * record service and the outbox ask them by themselves, so no caller can leave them out.
 */
export const processingRestrictions: RecordRestrictions = {
  async assertEditable(ctx, { module, ids }) {
    if (!ids.length || !holdsPeople(module)) return;
    const held = await heldRecords(ctx, await complianceSettings(ctx), "edit", { module, ids });
    if (held.size) throw new RecordLockedError(PROCESSING_STOPPED);
  },
  async callGuard(ctx) {
    const held = await heldRecords(ctx, await complianceSettings(ctx), "call");
    if (!held.size) return undefined;
    // Record ids are unique in the organization, whatever the module.
    const ids = new Set([...held.values()].flatMap((records) => [...records]));
    return ({ record, previous }) => {
      if (callsSomebody(ids, record, previous))
        throw new RecordLockedError(
          errorText("callStopped", "The compliance settings allow no call with this person."),
        );
    };
  },
  async assertMail({ orgId }, recipients) {
    const all = Object.values(recipients).flat();
    const ctx = systemOrgContext(orgId);
    const stopped = new Set(await addressesWithoutMail(ctx, all));
    const closed = stopped.size ? stopped : new Set(await optedOutAddresses(ctx, all));
    if (!closed.size) return;
    const text = stopped.size
      ? errorText("mailStopped", "The compliance settings allow no mail to this person.")
      : errorText(MAIL_OPTED_OUT, "This person has unsubscribed from e-mails.");
    throw new ValidationError(
      Object.fromEntries(
        Object.entries(recipients).flatMap(([field, addresses]) =>
          addresses.some((address) => closed.has(address.trim().toLowerCase()))
            ? [[field, [text]]]
            : [],
        ),
      ),
      text,
    );
  },
};

/** The addresses among `emails` that must get no message now. */
export async function addressesWithoutMail(
  ctx: OrgContext,
  emails: readonly string[],
): Promise<string[]> {
  const settings = await complianceSettings(ctx);
  if (!settings.enabled || !emails.length) return [];
  const wanted = new Set(emails.map((email) => email.trim().toLowerCase()));
  const people = peopleIn(
    await recordStoreOf(ctx),
    await peopleModules(ctx, settings.modules),
    ({ email, others }) => [email, ...others].some((address) => wanted.has(address)),
  ).filter((person) => !person.deleted);
  if (!people.length) return [];
  const home = await governing(ctx);
  const { bases, consents } = await withOrg(home, async (tx) => {
    const bases = new Map<string, Awaited<ReturnType<typeof readBases>>>();
    for (const module of new Set(people.map((person) => person.module)))
      bases.set(module, await readBases(tx, home.orgId, module));
    const consents = await readConsents(tx, home.orgId, [
      ...new Set(people.map((person) => subjectOf(home.orgId, person))),
    ]);
    return { bases, consents };
  });
  const now = new Date();
  return [
    ...new Set(
      people
        .filter(
          (person) =>
            forbidden(
              settings,
              standingOf(
                bases.get(person.module)?.get(person.id),
                consents.get(subjectOf(home.orgId, person)),
              ),
              now,
            ).email,
        )
        .flatMap(({ email, others }) => [email, ...others])
        .filter((address) => wanted.has(address)),
    ),
  ];
}
