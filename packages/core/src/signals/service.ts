import { randomUUID } from "node:crypto";
import { type SQL, sql } from "drizzle-orm";
import type { z } from "zod";
import { getAccessSnapshot } from "../access/context";
import { adminPermitted } from "../access-gate";
import { iso, isUuid, type Row, rowsOf } from "../approvals/shared";
import { expandPeople } from "../automation/people";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { parseInput } from "../functions/service";
import { clean } from "../functions/values";
import { type JobDefinition, JobExecutionError, type JobHandler, type JobQueue } from "../jobs";
import { getNotificationService } from "../notifications";
import { afterOrgTransaction, listMemberIds, systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { RecordKey, SignalDraft } from "./events";
import { readable, type SignalReader } from "./inbox";
import {
  BUILT_IN_SIGNALS,
  customIdOf,
  customKey,
  definitionInputSchema,
  enabledAtFirst,
  type ICON_TYPES,
  isOurs,
  namespaceOf,
  raisedSignalSchema,
  SIGNAL_LIMITS,
  type SignalChoice,
  type SignalDefinition,
  type SignalDefinitionInput,
  type SignalRecipient,
  type SignalSetting,
  type SignalSource,
  signalSettingsSchema,
} from "./model";

export const SIGNAL_DELIVERY_JOB_KIND = "signal_delivery";
export const signalJobDefinitions: readonly JobDefinition[] = [
  // `slotRef` is the moment of the delivery: one job for every signal of the seconds before it.
  { kind: SIGNAL_DELIVERY_JOB_KIND, version: 1, referenceKeys: ["slotRef"], retrySafe: true },
];
const SLOT_MS = 2_000;
const BATCH = 100;

export interface SignalDeps {
  jobQueue: JobQueue;
  /** What a person may see now. */
  readerFor(orgId: string, userId: string): Promise<SignalReader>;
  /** The owners of records, read as the system. */
  ownersOf(orgId: string, records: readonly RecordKey[]): Promise<ReadonlyMap<string, string>>;
  /** Tells the scoring rules of signals that an administrator made; may hear of one twice. */
  score?(
    orgId: string,
    signals: readonly { id: string; source: SignalSource; record: RecordKey }[],
  ): Promise<void>;
}

export const keyOfRecord = ({ module, id }: RecordKey) => `${module}:${id}`;

/** Settings of signals belong to `admin.manageAutomation`, like the scoring rules that use them. */
export async function requireSignalsAdmin(ctx: OrgContext): Promise<void> {
  if (!(await adminPermitted(ctx, "manageAutomation", getAccessSnapshot)))
    throw new ForbiddenError(undefined, "permission_denied");
}

const definitionRow = (row: Row): SignalDefinition => ({
  id: String(row.id),
  label: String(row.label),
  service: String(row.service),
  namespace: String(row.namespace),
  hasIcon: row.has_icon === true,
  createdAt: iso(row.created_at),
});
const DEFINITION = sql.raw(
  "id, label, service, namespace, icon IS NOT NULL AS has_icon, created_at",
);

const definitionsIn = async (tx: Transaction, orgId: string) =>
  rowsOf(
    await tx.execute(sql`SELECT ${DEFINITION} FROM signal_definitions
      WHERE organization_id = ${orgId} ORDER BY lower(service), created_at, id`),
  ).map(definitionRow);

async function storedSettings(tx: Transaction, orgId: string) {
  const rows = rowsOf(
    await tx.execute(
      sql`SELECT source, enabled, also_notify FROM signal_settings WHERE organization_id = ${orgId}`,
    ),
  );
  return new Map(rows.map((row) => [String(row.source), row]));
}

const settingsFrom =
  (stored: ReadonlyMap<string, Row>) =>
  (source: SignalSource): SignalSetting => {
    const row = stored.get(source);
    return {
      source,
      enabled: row ? row.enabled === true : enabledAtFirst(source),
      alsoNotify: (row?.also_notify ?? []) as SignalRecipient[],
    };
  };

const settingsIn = async (tx: Transaction, orgId: string) =>
  settingsFrom(await storedSettings(tx, orgId));

/** Refuses anything but a small picture that a browser only shows. */
function checkedIcon(icon: string): string {
  const refuse = (code: string) => new ValidationError({ icon: [code] });
  const match = /^data:([a-z/]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(icon);
  if (!match) throw refuse("picture");
  const bytes = Buffer.from(match[2] ?? "", "base64");
  if (bytes.length > SIGNAL_LIMITS.iconBytes) throw refuse("too_long");
  const type = pictureType(bytes);
  if (!type) throw refuse("picture");
  return `data:${type};base64,${bytes.toString("base64")}`;
}
function pictureType(bytes: Buffer): (typeof ICON_TYPES)[number] | null {
  const starts = (hex: string) => bytes.subarray(0, hex.length / 2).toString("hex") === hex;
  if (starts("89504e470d0a1a0a")) return "image/png";
  if (starts("ffd8ff")) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("latin1"))) return "image/gif";
  return bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
    ? "image/webp"
    : null;
}

const notFound = () => new NotFoundError(errorText("signalNotFound", "Signal not found."));

type Raised = z.output<typeof raisedSignalSchema>;
export const parseRaised = (raw: unknown): Raised =>
  clean(parseInput(raisedSignalSchema, raw)) as Raised;

/** The signals of an organization: their settings, raising and delivering them (ADR 0039). */
export class Signals {
  /** The last delivery that is on the queue, by organization, so that a burst asks only once. */
  private readonly awaited = new Map<string, number>();

  constructor(private readonly deps: SignalDeps) {}

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await requireSignalsAdmin(ctx);
    return withOrg(ctx, work);
  }

  // --- settings ----------------------------------------------------------------------------

  settings(ctx: OrgContext): Promise<{
    settings: SignalSetting[];
    definitions: SignalDefinition[];
    /** Signals only we have that this organization has had on, whether they are on now or not. */
    ours: SignalSource[];
  }> {
    return this.managed(ctx, async (tx) => {
      const definitions = await definitionsIn(tx, ctx.orgId);
      const stored = await storedSettings(tx, ctx.orgId);
      const setting = settingsFrom(stored);
      return {
        definitions,
        ours: BUILT_IN_SIGNALS.filter((source) => isOurs(source) && stored.has(source)),
        settings: [...BUILT_IN_SIGNALS, ...definitions.map(({ id }) => customKey(id))].map(setting),
      };
    });
  }

  /** Stores the settings that are sent; answers those that really changed, as they were before. */
  saveSettings(
    ctx: OrgContext,
    raw: unknown,
  ): Promise<{ before: SignalSetting; after: SignalSetting; name: string }[]> {
    const wanted = parseInput(signalSettingsSchema, raw);
    return this.managed(ctx, async (tx) => {
      const definitions = new Map(
        (await definitionsIn(tx, ctx.orgId)).map((one) => [customKey(one.id) as string, one]),
      );
      const setting = await settingsIn(tx, ctx.orgId);
      const changes = [];
      for (const { source: name, enabled, alsoNotify } of wanted) {
        const own = definitions.get(name);
        if (!own && !(BUILT_IN_SIGNALS as readonly string[]).includes(name)) throw notFound();
        const source = name as SignalSource;
        const before = setting(source);
        const after = { source, enabled, alsoNotify };
        if (
          before.enabled === enabled &&
          JSON.stringify(before.alsoNotify) === JSON.stringify(alsoNotify)
        )
          continue;
        for (const person of alsoNotify)
          if (!(await isKnown(tx, ctx.orgId, person)))
            throw new ValidationError({ [source]: ["recipient"] });
        await tx.execute(sql`INSERT INTO signal_settings
            (organization_id, source, enabled, also_notify, updated_by)
          VALUES (${ctx.orgId}, ${source}, ${enabled}, ${JSON.stringify(alsoNotify)}::jsonb, ${ctx.userId})
          ON CONFLICT (organization_id, source) DO UPDATE SET enabled = EXCLUDED.enabled,
            also_notify = EXCLUDED.also_notify, updated_by = EXCLUDED.updated_by, updated_at = now()`);
        changes.push({ before, after, name: own?.label ?? source });
      }
      return changes;
    });
  }

  // --- signals an administrator makes ------------------------------------------------------

  async createDefinition(ctx: OrgContext, raw: SignalDefinitionInput): Promise<SignalDefinition> {
    const input = parseInput(definitionInputSchema, raw);
    const icon = input.icon ? checkedIcon(input.icon) : null;
    return this.managed(ctx, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`signals:${ctx.orgId}`}, 0))`,
      );
      const known = await definitionsIn(tx, ctx.orgId);
      if (known.length >= SIGNAL_LIMITS.definitions)
        throw new ConflictError(
          errorText(
            "signalLimit",
            `You can keep ${SIGNAL_LIMITS.definitions} signals of your own at most.`,
            { max: SIGNAL_LIMITS.definitions },
          ),
        );
      assertFreeLabel(known, input);
      const wanted = namespaceOf(input.service, input.label);
      const taken = new Set(known.map(({ namespace }) => namespace));
      let namespace = wanted;
      for (let count = 2; taken.has(namespace); count++) namespace = `${wanted}_${count}`;
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO signal_definitions
            (organization_id, id, label, service, namespace, icon, created_by)
          VALUES (${ctx.orgId}, ${randomUUID()}, ${input.label}, ${input.service}, ${namespace},
            ${icon}, ${ctx.userId}) RETURNING ${DEFINITION}`),
      );
      return definitionRow(row as Row);
    });
  }

  async updateDefinition(
    ctx: OrgContext,
    id: string,
    raw: SignalDefinitionInput,
  ): Promise<SignalDefinition> {
    const input = parseInput(definitionInputSchema, raw);
    const icon = input.icon ? checkedIcon(input.icon) : null;
    if (!isUuid(id)) throw notFound();
    return this.managed(ctx, async (tx) => {
      assertFreeLabel(
        (await definitionsIn(tx, ctx.orgId)).filter((one) => one.id !== id),
        input,
      );
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE signal_definitions SET label = ${input.label},
            service = ${input.service}
            ${input.icon === undefined ? sql`` : sql`, icon = ${icon}`}
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING ${DEFINITION}`),
      );
      if (!row) throw notFound();
      return definitionRow(row);
    });
  }

  /** Its settings, its signals and what the bell shows of them go with it. */
  async deleteDefinition(ctx: OrgContext, id: string): Promise<{ id: string; label: string }> {
    if (!isUuid(id)) throw notFound();
    return this.managed(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`DELETE FROM signal_definitions
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id, label`),
      );
      if (!row) throw notFound();
      await tx.execute(sql`DELETE FROM signal_settings
        WHERE organization_id = ${ctx.orgId} AND source = ${customKey(id)}`);
      return { id, label: String(row.label) };
    });
  }

  /** The picture of a signal, for any member: the bell shows it. */
  async icon(ctx: OrgContext, id: string): Promise<{ type: string; bytes: Buffer }> {
    const [row] = isUuid(id)
      ? await withOrg(ctx, async (tx) =>
          rowsOf(
            await tx.execute(sql`SELECT icon FROM signal_definitions
              WHERE organization_id = ${ctx.orgId} AND id = ${id} AND icon IS NOT NULL`),
          ),
        )
      : [];
    const match = /^data:([a-z/]+);base64,(.+)$/.exec(String(row?.icon ?? ""));
    if (!match) throw notFound();
    return { type: match[1] as string, bytes: Buffer.from(match[2] as string, "base64") };
  }

  /** Names of the signals an administrator made, for the scoring rules. */
  definitions(ctx: OrgContext): Promise<SignalDefinition[]> {
    return withOrg(ctx, (tx) => definitionsIn(tx, ctx.orgId));
  }

  // --- what one person wants to hear of ----------------------------------------------------

  /** The signals that are switched on, and which of them the person does not want. */
  choices(ctx: OrgContext): Promise<SignalChoice[]> {
    return withOrg(ctx, async (tx) => {
      const definitions = await definitionsIn(tx, ctx.orgId);
      const setting = await settingsIn(tx, ctx.orgId);
      const muted = (await mutedIn(tx, ctx.orgId, [ctx.userId])).get(ctx.userId) ?? new Set();
      const own = new Map(definitions.map((one) => [customKey(one.id) as SignalSource, one]));
      return [...BUILT_IN_SIGNALS, ...own.keys()]
        .filter((source) => setting(source).enabled)
        .map((source) => {
          const found = own.get(source);
          return {
            source,
            custom: found ? { label: found.label, service: found.service } : null,
            muted: muted.has(source),
          };
        });
    });
  }

  /** A signal that is off now is not among the choices: the wish for it waits until it is on again. */
  async saveMuted(ctx: OrgContext, muted: readonly string[]): Promise<SignalChoice[]> {
    await withOrg(ctx, async (tx) => {
      const known = new Set<string>([
        ...BUILT_IN_SIGNALS,
        ...(await definitionsIn(tx, ctx.orgId)).map(({ id }) => customKey(id)),
      ]);
      const setting = await settingsIn(tx, ctx.orgId);
      const before = (await mutedIn(tx, ctx.orgId, [ctx.userId])).get(ctx.userId) ?? new Set();
      const off = [...before].filter((source) => !setting(source as SignalSource).enabled);
      const kept = [...new Set([...muted, ...off])].filter((source) => known.has(source));
      await tx.execute(sql`INSERT INTO signal_preferences (organization_id, user_id, muted)
        VALUES (${ctx.orgId}, ${ctx.userId}, ${sql.param(kept)})
        ON CONFLICT (organization_id, user_id) DO UPDATE SET muted = EXCLUDED.muted`);
    });
    return this.choices(ctx);
  }

  // --- raising -----------------------------------------------------------------------------

  /**
   * Stores built-in signals whose source is on; joins the caller's transaction if there is one.
   * Who hears of them is worked out later, so the write that caused them does not wait for it.
   */
  raise = async (orgId: string, drafts: readonly SignalDraft[]): Promise<void> => {
    if (!drafts.length) return;
    await withOrg(systemOrgContext(orgId), async (tx) => {
      const setting = await settingsIn(tx, orgId);
      const wanted = drafts.filter(({ source }) => setting(source).enabled);
      if (!wanted.length) return;
      await tx.execute(sql`INSERT INTO signals (organization_id, source, dedupe_key, record_module,
          record_id, cause_module, cause_id, fields, actor_user_id, raised_at)
        VALUES ${sql.join(
          wanted.map(
            (draft) => sql`(${orgId}, ${draft.source}, ${draft.key}, ${draft.record.module},
              ${draft.record.id}, ${draft.cause?.module ?? null}, ${draft.cause?.id ?? null},
              ${sql.param([...(draft.fields ?? [])])}, ${draft.actorUserId || null},
              ${(draft.raisedAt ?? new Date()).toISOString()}::timestamptz)`,
          ),
          sql`, `,
        )}
        ON CONFLICT (organization_id, dedupe_key) DO NOTHING`);
      await this.wake(orgId);
    });
  };

  /** Whether a built-in signal is on; for a caller that has a notice of its own to replace. */
  isOn(orgId: string, source: SignalSource): Promise<boolean> {
    return withOrg(systemOrgContext(orgId), async (tx) =>
      Boolean((await settingsIn(tx, orgId))(source).enabled),
    );
  }

  /** A signal of an administrator's own about a record the caller has found. */
  async raiseCustom(orgId: string, input: Raised, record: RecordKey): Promise<{ id: string }> {
    return withOrg(systemOrgContext(orgId), async (tx) => {
      const definition = (await definitionsIn(tx, orgId)).find(
        ({ namespace }) => namespace === input.signal_namespace.toLowerCase(),
      );
      if (!definition)
        throw new ValidationError({
          signal_namespace: [
            errorText("signalNamespace", "There is no signal with this namespace."),
          ],
        });
      const source = customKey(definition.id);
      if (!(await settingsIn(tx, orgId))(source).enabled)
        throw new ConflictError(errorText("signalOff", "The signal is switched off."));
      const key = `${source}:${input.request_id ?? randomUUID()}`;
      const [stored] = rowsOf(
        await tx.execute(sql`INSERT INTO signals (organization_id, source, definition_id, dedupe_key,
            record_module, record_id, subject, message, actions)
          VALUES (${orgId}, ${source}, ${definition.id}, ${key}, ${record.module}, ${record.id},
            ${input.subject}, ${input.message}, ${JSON.stringify(input.actions)}::jsonb)
          ON CONFLICT (organization_id, dedupe_key) DO NOTHING RETURNING id`),
      );
      const [found] = stored
        ? [stored]
        : rowsOf(
            await tx.execute(sql`SELECT id FROM signals
              WHERE organization_id = ${orgId} AND dedupe_key = ${key}`),
          );
      if (stored) await this.wake(orgId);
      return { id: String(found?.id) };
    });
  }

  /** Asks for a delivery once the signals are committed; the sweep finds what gets lost here. */
  private async wake(orgId: string): Promise<void> {
    const ask = async () => {
      const slot = (Math.floor(Date.now() / SLOT_MS) + 1) * SLOT_MS;
      if (this.awaited.get(orgId) === slot) return;
      try {
        await this.deps.jobQueue.enqueue(
          { organizationId: orgId },
          {
            kind: SIGNAL_DELIVERY_JOB_KIND,
            payloadVersion: 1,
            payload: { slotRef: String(slot) },
            idempotencyKey: `signals-${slot}`,
            runAt: slot,
          },
        );
        this.awaited.set(orgId, slot);
      } catch (error) {
        console.error("Signals wait for the next sweep", error);
      }
    };
    const later = afterOrgTransaction();
    if (later) later(ask);
    else await ask();
  }

  // --- delivering --------------------------------------------------------------------------

  /**
   * Writes the notifications of every waiting signal. Safe to repeat and to run twice at a time:
   * a person has at most one notification of a signal, and a signal is marked together with them.
   */
  async deliver(orgId: string): Promise<number> {
    const ctx = systemOrgContext(orgId);
    for (let total = 0; ; ) {
      const waiting = await withOrg(ctx, async (tx) => {
        const rows = rowsOf(
          await tx.execute(sql`SELECT id, source, record_module, record_id, cause_module, cause_id,
              fields, actor_user_id FROM signals
            WHERE organization_id = ${orgId} AND delivered_at IS NULL ORDER BY id LIMIT ${BATCH}`),
        );
        if (!rows.length) return [];
        const setting = await settingsIn(tx, orgId);
        const also = new Map<string, string[]>();
        for (const source of new Set(rows.map((row) => String(row.source))))
          also.set(
            source,
            await expandPeople(tx, orgId, setting(source as SignalSource).alsoNotify),
          );
        return rows.map((row) => ({
          id: String(row.id),
          source: row.source as SignalSource,
          record: { module: String(row.record_module), id: String(row.record_id) },
          cause: row.cause_id
            ? { module: String(row.cause_module), id: String(row.cause_id) }
            : null,
          fields: (row.fields ?? []) as string[],
          actor: row.actor_user_id ? String(row.actor_user_id) : null,
          also: also.get(String(row.source)) ?? [],
        }));
      });
      if (!waiting.length) return total;
      const owners = await this.deps.ownersOf(
        orgId,
        waiting.flatMap(({ record, cause }) => (cause ? [record, cause] : [record])),
      );
      // Records go on naming people who have left the organization.
      const members = new Set(await listMemberIds(orgId));
      const people = new Map<string, typeof waiting>();
      for (const signal of waiting)
        for (const userId of new Set(
          [
            owners.get(keyOfRecord(signal.record)),
            signal.cause ? owners.get(keyOfRecord(signal.cause)) : undefined,
            ...signal.also,
          ].filter(
            (id): id is string => id !== undefined && members.has(id) && id !== signal.actor,
          ),
        ))
          people.set(userId, [...(people.get(userId) ?? []), signal]);
      const allowed = new Map<string, string[]>();
      for (const [userId, signals] of people) {
        const seen = await readable(await this.deps.readerFor(orgId, userId), signals);
        for (const { id } of signals)
          if (seen.has(id)) allowed.set(id, [...(allowed.get(id) ?? []), userId]);
      }
      // Before they are marked: counting one twice does nothing, and none may get lost.
      const own = waiting.filter(({ source }) => customIdOf(source) !== null);
      if (own.length) await this.deps.score?.(orgId, own);
      await withOrg(ctx, async (tx) => {
        const muted = await mutedIn(tx, orgId, [...people.keys()]);
        for (const { id, source, record, actor } of waiting)
          await getNotificationService().notify(tx, orgId, {
            recipients: (allowed.get(id) ?? []).filter((user) => !muted.get(user)?.has(source)),
            kind: "signal",
            // Ids only: the texts are read with the rights the person has when they look.
            subject: { source, recordModule: record.module, recordId: record.id },
            actorUserId: actor,
            signalId: id,
          });
        await tx.execute(sql`UPDATE signals SET delivered_at = now()
          WHERE organization_id = ${orgId} AND delivered_at IS NULL AND id IN ${idList(waiting)}`);
      });
      total += waiting.length;
      if (waiting.length < BATCH) return total;
    }
  }

  /** Removes signals and their notifications when they are old; many of them bit by bit. */
  async clean(orgId: string, now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - SIGNAL_LIMITS.keptDays * 86_400_000).toISOString();
    for (let total = 0; ; ) {
      const result = await withOrg(systemOrgContext(orgId), (tx) =>
        tx.execute(sql`DELETE FROM signals WHERE organization_id = ${orgId} AND id IN (
          SELECT id FROM signals WHERE organization_id = ${orgId}
            AND raised_at < ${before}::timestamptz AND delivered_at IS NOT NULL LIMIT 1000)`),
      );
      const gone = result.rowCount ?? 0;
      total += gone;
      if (gone < 1000) return total;
    }
  }

  handler(): JobHandler {
    return {
      kind: SIGNAL_DELIVERY_JOB_KIND,
      version: 1,
      isCurrent: async () => true,
      run: async (context) => {
        await context.checkpoint();
        try {
          await this.deliver(context.organizationId);
        } catch (error) {
          console.error("Signals could not be delivered", error);
          throw new JobExecutionError({ code: "transient", retryable: true }, error);
        }
      },
    };
  }
}

const idList = (items: readonly { id: string }[]): SQL =>
  sql`(${sql.join(
    items.map(({ id }) => sql`${id}::uuid`),
    sql`, `,
  )})`;

function assertFreeLabel(
  known: readonly SignalDefinition[],
  { label, service }: { label: string; service: string },
): void {
  const fold = (text: string) => text.toLocaleLowerCase("tr");
  if (known.some((one) => fold(one.label) === fold(label) && fold(one.service) === fold(service)))
    throw new ValidationError({ label: ["taken"] });
}

async function isKnown(tx: Transaction, orgId: string, { kind, id }: SignalRecipient) {
  if (!isUuid(id)) return false;
  const query =
    kind === "user"
      ? sql`SELECT 1 FROM memberships WHERE organization_id = ${orgId} AND user_id = ${id}`
      : kind === "role"
        ? sql`SELECT 1 FROM access_roles WHERE organization_id = ${orgId} AND id = ${id}`
        : sql`SELECT 1 FROM access_groups WHERE organization_id = ${orgId} AND id = ${id}`;
  return (await tx.execute(query)).rows.length > 0;
}

async function mutedIn(tx: Transaction, orgId: string, users: readonly string[]) {
  const result = new Map<string, Set<string>>();
  if (!users.length) return result;
  for (const row of rowsOf(
    await tx.execute(sql`SELECT user_id, muted FROM signal_preferences
      WHERE organization_id = ${orgId} AND user_id::text = ANY(${sql.param([...users])}::text[])`),
  ))
    result.set(String(row.user_id), new Set(row.muted as string[]));
  return result;
}
