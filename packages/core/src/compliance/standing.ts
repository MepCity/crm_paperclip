import { sql } from "drizzle-orm";
import { isoOrNull, rowsOf } from "../approvals/shared";
import { errorText, RecordLockedError } from "../errors";
import { peopleIn, personIn, recordStoreOf } from "../records/fixture/people";
import type { RecordWriteObserver } from "../records/write-observer";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  type Basis,
  type ContactChannel,
  forbidden,
  type Standing,
  type StoredConsent,
} from "./model";
import { complianceSettings, holdsPeople, peopleModules, readSettings } from "./settings";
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

/** Whether a write of these records has to be refused; reads nothing while the area is off. */
async function lockedAmong(
  ctx: OrgContext,
  module: string,
  ids: readonly string[],
): Promise<boolean> {
  if (!ids.length || !holdsPeople(module)) return false;
  const found = await withOrg(ctx, async (tx) => {
    const settings = await readSettings(tx, ctx.orgId);
    if (!settings.enabled || !settings.modules.includes(module)) return null;
    return { settings, bases: await readBases(tx, ctx.orgId, module, ids) };
  });
  if (!found?.bases.size) return false;
  const { settings, bases } = found;
  if ([...bases.values()].some((base) => base.stopped)) return true;
  if (settings.consent.without === "process") return false;
  const asked = [...bases].flatMap(([id, base]) => (base.basis === "consent" ? [id] : []));
  if (!asked.length) return false;
  const [people] = await peopleModules(ctx, [module]);
  const store = await recordStoreOf(ctx);
  const subjects = new Map(
    asked.flatMap((id) => {
      const person = people && personIn(store, people, id);
      return person ? [[id, subjectOf(ctx.orgId, person)] as const] : [];
    }),
  );
  const consents = await withOrg(ctx, (tx) =>
    readConsents(tx, ctx.orgId, [...new Set(subjects.values())]),
  );
  const now = new Date();
  return asked.some(
    (id) =>
      forbidden(settings, standingOf(bases.get(id), consents.get(subjects.get(id) ?? "")), now)
        .edit,
  );
}

/**
 * The lock of the area on the ordinary way of every write (ADR 0042). It is one more observer
 * beside approvals and the locking rules of a module, so none of them has to know the others.
 */
export const processingGuard = (ctx: OrgContext): RecordWriteObserver => ({
  async assertEditable({ module, ids }) {
    if (await lockedAmong(ctx, module, ids))
      throw new RecordLockedError(
        errorText(
          "processingStopped",
          "This record is locked for processing under the compliance settings.",
        ),
      );
  },
  afterWrite: async () => {},
});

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
    (person) => wanted.has(person.email),
  ).filter((person) => !person.deleted);
  if (!people.length) return [];
  const { bases, consents } = await withOrg(ctx, async (tx) => ({
    bases: new Map(
      await Promise.all(
        [...new Set(people.map((person) => person.module))].map(
          async (module) => [module, await readBases(tx, ctx.orgId, module)] as const,
        ),
      ),
    ),
    consents: await readConsents(tx, ctx.orgId, [
      ...new Set(people.map((person) => subjectOf(ctx.orgId, person))),
    ]),
  }));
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
                consents.get(subjectOf(ctx.orgId, person)),
              ),
              now,
            ).email,
        )
        .map((person) => person.email),
    ),
  ];
}
