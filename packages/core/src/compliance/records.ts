import { sql } from "drizzle-orm";
import { catalogueNameOf } from "../access/catalogue";
import { getAccessSnapshot } from "../access/context";
import { can } from "../access/evaluate";
import { assertSetupOpen, closedSetups } from "../access/team-setup";
import { iso, isoOrNull, isUuid, type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, ForbiddenError, NotFoundError, parseInput } from "../errors";
import { createOpaqueToken } from "../portals/auth/tokens";
import type { RecordService } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { type Person, peopleIn, personIn, recordStoreOf } from "../records/fixture/people";
import { assertNotSandbox, isSandbox, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  BASES,
  type Basis,
  COMPLIANCE_LIMITS,
  CONSENT_STATES,
  type ComplianceSettings,
  type ConsentState,
  consentInputSchema,
  consentState,
  forbidden,
  type PersonRequest,
  type PrivacyEvent,
  REQUEST_TYPES,
  type RecordPrivacy,
  type RequestType,
} from "./model";
import {
  complianceSettings,
  isComplianceManager,
  peopleModules,
  requireComplianceManager,
} from "./settings";
import { listOf, readBases, readConsents, standingOf } from "./standing";
import { subjectOf } from "./subject";

const HISTORY_SHOWN = 100;
const DAY_MS = 86_400_000;

const missing = () => new NotFoundError(errorText("recordNotFound", "Record not found."));
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;

/** The records as the person of `ctx` may see and change them. */
export const viewerRecords = (ctx: OrgContext): RecordService =>
  createFixtureRecordService(ctx, {
    schema: fixtureSchemaCoordinator(),
    access: () => getAccessSnapshot(ctx),
  });

export async function requireEnabled(ctx: OrgContext, module: string): Promise<ComplianceSettings> {
  await assertNotSandbox(ctx.orgId);
  const settings = await complianceSettings(ctx);
  if (!settings.enabled || !settings.modules.includes(module))
    throw new ConflictError(
      errorText("complianceOff", "Compliance is not switched on for this module."),
    );
  return settings;
}

export async function seen(
  ctx: OrgContext,
  module: string,
  id: string,
  edit: boolean,
): Promise<Person> {
  const record = await viewerRecords(ctx).get(module, id);
  if (edit) {
    const access = await getAccessSnapshot(ctx);
    if (record.$access === "read" || !can(access, catalogueNameOf(module), "edit"))
      throw new ForbiddenError(undefined, "permission_denied");
  }
  const [people] = await peopleModules(ctx, [module]);
  const person = people && personIn(await recordStoreOf(ctx), people, id);
  if (!person) throw missing();
  return person;
}

const requestRow = (row: Row): PersonRequest => ({
  id: String(row.id),
  module: String(row.module),
  recordId: String(row.record_id),
  type: row.type as RequestType,
  via: row.via as PersonRequest["via"],
  note: String(row.note),
  status: row.status as PersonRequest["status"],
  createdBy: row.created_by === null ? null : String(row.created_by),
  createdAt: iso(row.created_at),
  closedBy: row.closed_by === null ? null : String(row.closed_by),
  closedAt: isoOrNull(row.closed_at),
});

export async function note(
  tx: Transaction,
  orgId: string,
  target: { module: string; id: string } | { subject: string },
  kind: string,
  detail: Record<string, unknown>,
  actorId: string | null,
): Promise<void> {
  const record = "module" in target ? target : null;
  await tx.execute(sql`INSERT INTO compliance_history
      (organization_id, module, record_id, subject, kind, detail, actor_id)
    VALUES (${orgId}, ${record?.module ?? null}, ${record?.id ?? null},
      ${"subject" in target ? target.subject : null}, ${kind}, ${json(detail)}, ${actorId})`);
}

/** How a record came in, from the first entry of its own story. */
async function sourceOf(ctx: OrgContext, module: string, id: string): Promise<string | null> {
  for (const event of (await recordStoreOf(ctx)).history.values())
    if (
      event.kind === "record_created" &&
      event.stream.module === module &&
      event.stream.recordId === id
    )
      return event.source;
  return null;
}

/** What the section on the record page shows; null while the area is off, and in a sandbox. */
export async function recordPrivacy(
  ctx: OrgContext,
  module: string,
  id: string,
): Promise<(RecordPrivacy & { manages: boolean }) | null> {
  if (await isSandbox(ctx.orgId)) return null;
  const settings = await complianceSettings(ctx);
  if (!settings.enabled || !settings.modules.includes(module)) return null;
  const person = await seen(ctx, module, id, false);
  const subject = subjectOf(ctx.orgId, person);
  const kinds = Object.values(settings.fields[module] ?? {});
  const [source, manages] = await Promise.all([
    sourceOf(ctx, module, id),
    isComplianceManager(ctx),
  ]);
  const now = new Date();
  return withOrg(ctx, async (tx) => {
    const standing = standingOf(
      (await readBases(tx, ctx.orgId, module, [id])).get(id),
      (await readConsents(tx, ctx.orgId, [subject])).get(subject),
    );
    const requests = rowsOf(
      await tx.execute(sql`SELECT * FROM compliance_requests WHERE organization_id = ${ctx.orgId}
        AND module = ${module} AND record_id = ${id} ORDER BY status DESC, id DESC`),
    ).map(requestRow);
    const history = rowsOf(
      await tx.execute(sql`SELECT id, kind, detail, actor_id, at FROM compliance_history
        WHERE organization_id = ${ctx.orgId}
          AND ((module = ${module} AND record_id = ${id}) OR subject = ${subject})
        ORDER BY id DESC LIMIT ${HISTORY_SHOWN}`),
    ).map(
      (row): PrivacyEvent => ({
        id: String(row.id),
        kind: String(row.kind),
        detail: row.detail as Record<string, unknown>,
        actorId: row.actor_id === null ? null : String(row.actor_id),
        at: iso(row.at),
      }),
    );
    const { consent } = standing;
    return {
      source,
      normal: kinds.filter((kind) => kind === "normal").length,
      sensitive: kinds.filter((kind) => kind === "sensitive").length,
      basis: standing.basis,
      note: standing.note,
      stopped: standing.stopped,
      consent: {
        state: consentState(consent, now),
        expiresAt: consent?.expiresAt ?? null,
        givenOn: consent?.givenOn ?? null,
        method: consent?.method ?? null,
        channels: consent?.channels ?? [],
        shared: person.email !== "",
      },
      restricted: forbidden(settings, standing, now),
      requests,
      history,
      manages,
    };
  });
}

/** Sets the ground of processing of the given records; all of them or none. */
export async function setBasis(
  ctx: OrgContext,
  module: string,
  ids: readonly string[],
  basis: Basis,
  text = "",
): Promise<void> {
  await requireEnabled(ctx, module);
  const chosen = [...new Set(ids)];
  if (!BASES.includes(basis) || !chosen.length || chosen.length > COMPLIANCE_LIMITS.records)
    throw new ConflictError(errorText("invalidChange", "This change is not possible."));
  for (const id of chosen) await seen(ctx, module, id, true);
  const remark = text.trim().slice(0, 1000);
  await withOrg(ctx, async (tx) => {
    const before = await readBases(tx, ctx.orgId, module, chosen);
    await tx.execute(sql`INSERT INTO compliance_records
        (organization_id, module, record_id, basis, note, updated_by)
      SELECT ${ctx.orgId}, ${module}, id, ${basis}, ${remark}, ${ctx.userId}
      FROM jsonb_array_elements_text(${JSON.stringify(chosen)}::jsonb) AS id
      ON CONFLICT (organization_id, module, record_id) DO UPDATE SET basis = excluded.basis,
        note = excluded.note, updated_by = excluded.updated_by, updated_at = now()`);
    for (const id of chosen) {
      const old = before.get(id);
      if ((old?.basis ?? "not_applicable") !== basis || (old?.note ?? "") !== remark)
        await note(
          tx,
          ctx.orgId,
          { module, id },
          "basis",
          { from: old?.basis ?? "not_applicable", to: basis, ...(remark ? { note: remark } : {}) },
          ctx.userId,
        );
    }
  });
}

/** Writes down what a person said by e-mail, on the phone or on paper. */
export async function recordConsent(
  ctx: OrgContext,
  module: string,
  id: string,
  raw: unknown,
): Promise<void> {
  const settings = await requireEnabled(ctx, module);
  const input = parseInput(consentInputSchema, raw);
  if (Date.parse(input.givenOn) > Date.now() + DAY_MS)
    throw new ConflictError(errorText("consentFuture", "Choose a day that is not in the future."));
  const subject = subjectOf(ctx.orgId, await seen(ctx, module, id, true));
  await withOrg(ctx, (tx) =>
    storeConsent(tx, ctx.orgId, settings, subject, {
      ...input,
      channels: input.status === "obtained" ? input.channels : [],
      actorId: ctx.userId,
    }),
  );
}

export async function storeConsent(
  tx: Transaction,
  orgId: string,
  settings: ComplianceSettings,
  subject: string,
  given: {
    status: "obtained" | "refused";
    method: string;
    givenOn: string;
    note: string;
    channels: readonly string[];
    actorId: string | null;
  },
): Promise<void> {
  const { validMonths } = settings.consent;
  await tx.execute(sql`INSERT INTO compliance_consents
      (organization_id, subject, status, expires_at, given_on, method, channels)
    VALUES (${orgId}, ${subject}, ${given.status}, ${
      given.status === "obtained" && validMonths
        ? sql`${given.givenOn}::date + make_interval(months => ${validMonths}::int)`
        : sql`NULL`
    }, ${given.givenOn}::date, ${given.method}, ${json(given.channels)})
    ON CONFLICT (organization_id, subject) DO UPDATE SET status = excluded.status,
      expires_at = excluded.expires_at, given_on = excluded.given_on, method = excluded.method,
      channels = excluded.channels, updated_at = now()`);
  await note(
    tx,
    orgId,
    { subject },
    given.status === "obtained" ? "consent_given" : "consent_refused",
    {
      method: given.method,
      day: given.givenOn,
      channels: given.channels,
      ...(given.note ? { note: given.note } : {}),
    },
    given.actorId,
  );
}

/**
 * Makes a link for the person of a record. The token is answered once and stored only as a hash;
 * an earlier link for the same purpose stops working. Asking for consent starts the waiting time,
 * unless there is a consent already.
 */
export async function makeLink(
  ctx: OrgContext,
  module: string,
  id: string,
  input: { purpose: "consent" | "request"; types?: readonly RequestType[]; language: "tr" | "en" },
): Promise<{ token: string; expiresAt: string }> {
  const settings = await requireEnabled(ctx, module);
  const subject = subjectOf(ctx.orgId, await seen(ctx, module, id, true));
  const types =
    input.purpose === "request" ? REQUEST_TYPES.filter((type) => input.types?.includes(type)) : [];
  if (input.purpose === "request" && !types.length)
    throw new ConflictError(errorText("requestTypes", "Choose at least one kind of request."));
  const days =
    input.purpose === "consent" ? settings.consent.waitingDays : COMPLIANCE_LIMITS.linkDays;
  const expiresAt = new Date(Date.now() + days * DAY_MS).toISOString();
  const { token, hash } = createOpaqueToken();
  await withOrg(ctx, async (tx) => {
    const old = rowsOf(
      await tx.execute(sql`DELETE FROM compliance_links WHERE organization_id = ${ctx.orgId}
        AND module = ${module} AND record_id = ${id} AND purpose = ${input.purpose}
        RETURNING id`),
    );
    if (old.length)
      await tx.execute(sql`DELETE FROM public_endpoint_keys WHERE organization_id = ${ctx.orgId}
        AND kind = 'compliance' AND target_id::text IN ${listOf(old.map((row) => String(row.id)))}`);
    const [link] = rowsOf(
      await tx.execute(sql`INSERT INTO compliance_links
          (organization_id, purpose, module, record_id, subject, types, language, expires_at,
            created_by)
        VALUES (${ctx.orgId}, ${input.purpose}, ${module}, ${id}, ${subject}, ${json(types)},
          ${input.language}, ${expiresAt}::timestamptz, ${ctx.userId}) RETURNING id`),
    );
    await tx.execute(sql`INSERT INTO public_endpoint_keys
        (key_hash, organization_id, kind, target_id)
      VALUES (${hash}, ${ctx.orgId}, 'compliance', ${String(link?.id)}::uuid)`);
    if (input.purpose === "consent")
      await tx.execute(sql`INSERT INTO compliance_consents
          (organization_id, subject, status, expires_at)
        VALUES (${ctx.orgId}, ${subject}, 'waiting', ${expiresAt}::timestamptz)
        ON CONFLICT (organization_id, subject) DO UPDATE SET status = 'waiting',
          expires_at = excluded.expires_at, given_on = NULL, method = NULL, channels = '[]'::jsonb,
          updated_at = now()
        WHERE compliance_consents.status <> 'obtained'
          OR compliance_consents.expires_at <= now()`);
    await note(
      tx,
      ctx.orgId,
      { module, id },
      input.purpose === "consent" ? "consent_asked" : "request_link",
      input.purpose === "consent" ? {} : { types },
      ctx.userId,
    );
  });
  return { token, expiresAt };
}

export async function addRequest(
  ctx: OrgContext,
  module: string,
  id: string,
  type: RequestType,
  text = "",
): Promise<void> {
  await requireEnabled(ctx, module);
  await seen(ctx, module, id, true);
  if (!REQUEST_TYPES.includes(type))
    throw new ConflictError(errorText("invalidChange", "This change is not possible."));
  await withOrg(ctx, (tx) =>
    storeRequest(tx, ctx.orgId, { module, id }, type, "manual", text, ctx.userId),
  );
}

export async function storeRequest(
  tx: Transaction,
  orgId: string,
  target: { module: string; id: string },
  type: RequestType,
  via: "manual" | "link",
  text: string,
  actorId: string | null,
): Promise<void> {
  const { rows } = await tx.execute(sql`INSERT INTO compliance_requests
      (organization_id, module, record_id, type, via, note, created_by)
    VALUES (${orgId}, ${target.module}, ${target.id}, ${type}, ${via},
      ${text.trim().slice(0, 2000)}, ${actorId})
    ON CONFLICT (organization_id, module, record_id, type) WHERE status = 'open' DO NOTHING
    RETURNING id`);
  if (rows.length) await note(tx, orgId, target, "request_added", { type, via }, actorId);
  else if (actorId)
    throw new ConflictError(
      errorText("requestOpen", "There is already an open request of this kind."),
    );
}

async function requestOf(tx: Transaction, orgId: string, id: string): Promise<PersonRequest> {
  const [row] = isUuid(id)
    ? rowsOf(
        await tx.execute(sql`SELECT * FROM compliance_requests WHERE organization_id = ${orgId}
          AND id = ${id} FOR UPDATE`),
      )
    : [];
  if (!row) throw new NotFoundError(errorText("requestNotFound", "Request not found."));
  return requestRow(row);
}

/** Ends a request once it was answered; an open one can also be removed if it was a mistake. */
export async function closeRequest(ctx: OrgContext, id: string, remove = false): Promise<void> {
  await requireComplianceManager(ctx);
  await withOrg(ctx, async (tx) => {
    const request = await requestOf(tx, ctx.orgId, id);
    if (remove)
      await tx.execute(sql`DELETE FROM compliance_requests WHERE organization_id = ${ctx.orgId}
        AND id = ${id}`);
    else if (request.status === "open")
      await tx.execute(sql`UPDATE compliance_requests SET status = 'closed', closed_at = now(),
        closed_by = ${ctx.userId} WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    else return;
    await note(
      tx,
      ctx.orgId,
      { module: request.module, id: request.recordId },
      remove ? "request_removed" : "request_closed",
      { type: request.type },
      ctx.userId,
    );
  });
}

/** Locks a record for processing, or lets it go again; ends the open request for it. */
export async function setStopped(
  ctx: OrgContext,
  module: string,
  id: string,
  stopped: boolean,
): Promise<void> {
  await requireComplianceManager(ctx);
  await requireEnabled(ctx, module);
  await seen(ctx, module, id, false);
  await withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`INSERT INTO compliance_records AS r
        (organization_id, module, record_id, stopped_at, stopped_by, updated_by)
      VALUES (${ctx.orgId}, ${module}, ${id}, ${stopped ? sql`now()` : sql`NULL`},
        ${stopped ? ctx.userId : null}, ${ctx.userId})
      ON CONFLICT (organization_id, module, record_id) DO UPDATE SET
        stopped_at = excluded.stopped_at, stopped_by = excluded.stopped_by,
        updated_by = excluded.updated_by, updated_at = now()
      WHERE (r.stopped_at IS NULL) = ${stopped} RETURNING record_id`);
    if (!rows.length) return;
    await note(tx, ctx.orgId, { module, id }, stopped ? "stopped" : "resumed", {}, ctx.userId);
    if (!stopped) return;
    const open = rowsOf(
      await tx.execute(sql`UPDATE compliance_requests SET status = 'closed', closed_at = now(),
          closed_by = ${ctx.userId}
        WHERE organization_id = ${ctx.orgId} AND module = ${module} AND record_id = ${id}
          AND type = 'stop' AND status = 'open' RETURNING id`),
    );
    if (open.length)
      await note(tx, ctx.orgId, { module, id }, "request_closed", { type: "stop" }, ctx.userId);
  });
}

/** Every live record of the person a record stands for, as far as `ctx` may see them. */
export async function recordsOfPerson(
  ctx: OrgContext,
  module: string,
  id: string,
): Promise<Person[]> {
  await requireComplianceManager(ctx);
  const settings = await requireEnabled(ctx, module);
  const person = await seen(ctx, module, id, false);
  if (!person.email) return [person];
  const found = peopleIn(
    await recordStoreOf(ctx),
    await peopleModules(ctx, settings.modules),
    (other) => other.email === person.email,
  ).filter((other) => !other.deleted);
  const records = viewerRecords(ctx);
  const visible: Person[] = [];
  for (const other of found)
    if (
      await records.get(other.module, other.id).then(
        () => true,
        () => false,
      )
    )
      visible.push(other);
  return visible;
}

/** Notes that the data of a person was read out or handed over as a file. */
export async function noteDownload(
  ctx: OrgContext,
  module: string,
  id: string,
  type: RequestType,
): Promise<void> {
  await withOrg(ctx, (tx) =>
    note(tx, ctx.orgId, { module, id }, "downloaded", { type }, ctx.userId),
  );
}

export interface ModuleOverview {
  module: string;
  records: number;
  stopped: number;
  bases: Record<Basis, number>;
  /** Only records on the ground of consent. */
  consents: Record<ConsentState, number>;
}
export type OverviewFilter = { basis: Basis } | { consent: ConsentState } | { stopped: true };

/** Every live person record with its standing; the administrator's page counts and lists them. */
async function* standings(ctx: OrgContext, modules: readonly string[]) {
  const store = await recordStoreOf(ctx);
  const now = new Date();
  const consents = await withOrg(ctx, (tx) => readConsents(tx, ctx.orgId));
  for (const people of await peopleModules(ctx, modules)) {
    const bases = await withOrg(ctx, (tx) => readBases(tx, ctx.orgId, people.module));
    for (const person of peopleIn(store, [people], () => true)) {
      if (person.deleted) continue;
      const base = bases.get(person.id);
      const consent =
        base?.basis === "consent"
          ? consentState(consents.get(subjectOf(ctx.orgId, person)) ?? null, now)
          : null;
      yield { person, basis: base?.basis ?? "not_applicable", consent, stopped: !!base?.stopped };
    }
  }
}

const zeros = <Key extends string>(keys: readonly Key[]) =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<Key, number>;

export async function complianceOverview(ctx: OrgContext): Promise<{
  modules: ModuleOverview[];
  requests: (PersonRequest & { name: string })[];
  erasures: { id: string; records: number; erasedBy: string; erasedAt: string; blocked: boolean }[];
}> {
  await requireComplianceManager(ctx);
  const settings = await complianceSettings(ctx);
  if (!settings.enabled) return { modules: [], requests: [], erasures: [] };
  // The people of a team module are shown to its own administrators only (ADR 0046).
  const closed = await closedSetups(ctx);
  const covered = settings.modules.filter((module) => !closed.has(module));
  const modules = new Map(
    covered.map((module): [string, ModuleOverview] => [
      module,
      { module, records: 0, stopped: 0, bases: zeros(BASES), consents: zeros(CONSENT_STATES) },
    ]),
  );
  for await (const { person, basis, consent, stopped } of standings(ctx, covered)) {
    const own = modules.get(person.module);
    if (!own) continue;
    own.records++;
    own.bases[basis]++;
    if (consent) own.consents[consent]++;
    if (stopped) own.stopped++;
  }
  const { requests, erasures } = await withOrg(ctx, async (tx) => ({
    requests: rowsOf(
      await tx.execute(sql`SELECT * FROM compliance_requests WHERE organization_id = ${ctx.orgId}
        AND status = 'open' ORDER BY id LIMIT 200`),
    )
      .map(requestRow)
      .filter(({ module }) => !closed.has(module)),
    erasures: rowsOf(
      await tx.execute(sql`SELECT * FROM compliance_erasures WHERE organization_id = ${ctx.orgId}
        ORDER BY id DESC LIMIT 100`),
    ).map((row) => ({
      id: String(row.id),
      records: Number(row.records),
      erasedBy: String(row.erased_by),
      erasedAt: iso(row.erased_at),
      blocked: row.subject !== null,
    })),
  }));
  const store = await recordStoreOf(ctx);
  const people = new Map(
    (await peopleModules(ctx, [...new Set(requests.map((one) => one.module))])).map((one) => [
      one.module,
      one,
    ]),
  );
  return {
    modules: [...modules.values()],
    requests: requests.map((request) => {
      const own = people.get(request.module);
      return { ...request, name: (own && personIn(store, own, request.recordId)?.name) || "" };
    }),
    erasures,
  };
}

/** The records behind one number of the overview. */
export async function overviewRecords(
  ctx: OrgContext,
  module: string,
  filter: OverviewFilter,
  limit = 200,
): Promise<{ total: number; records: { id: string; name: string }[] }> {
  await requireComplianceManager(ctx);
  await assertSetupOpen(ctx, [module]);
  await requireEnabled(ctx, module);
  const records: { id: string; name: string }[] = [];
  let total = 0;
  for await (const one of standings(ctx, [module])) {
    if (
      "basis" in filter
        ? one.basis !== filter.basis
        : "consent" in filter
          ? one.consent !== filter.consent
          : !one.stopped
    )
      continue;
    total++;
    if (records.length < limit) records.push({ id: one.person.id, name: one.person.name });
  }
  return { total, records };
}
