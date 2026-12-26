import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { iso, rowsOf } from "../approvals/shared";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../format";
import {
  JobCatalog,
  type JobDefinition,
  type JobHandler,
  type JobQueue,
  jobKey,
  PostgresJobQueue,
} from "../jobs";
import type { FieldDefinition, RecordData } from "../records/contract";
import { isJsonObject } from "../records/json";
import type { RecordWriteEvent, RecordWriteObserver } from "../records/write-observer";
import { organizationSystemContext, systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  identifierHash,
  identityKey,
  observeStages,
  type VersionFacts,
  visitsForEvent,
} from "./matching";
import { DEFAULT_IDENTIFIERS, type Touchpoint, type TrackingStage } from "./model";

export interface RecordReference {
  module: string;
  id: string;
}
interface TouchpointEvent {
  id: string;
  type: Touchpoint;
  module: string;
  record: RecordData;
  occurredAt: string;
  conversion?: readonly RecordReference[];
}
interface EventFacts {
  versions: VersionFacts[];
  conversion?: { targets: readonly RecordReference[]; keys: string[] };
}

type RecordReader = {
  get(module: string, id: string): Promise<RecordData>;
  getModuleProjection(module: string): Promise<{
    layoutId: string;
    fields: readonly FieldDefinition[];
  }>;
};
type ReaderFor = (ctx: OrgContext) => RecordReader;
interface Plan {
  finderId: string;
  version: number;
  stages: TrackingStage[];
  trackingSince: string;
}

export const pathFinderJobDefinition: JobDefinition = {
  kind: "path-finder-event",
  version: 1,
  referenceKeys: ["eventId"],
  retrySafe: true,
};
let queue: PostgresJobQueue | undefined;
/** Made at first use: new organizations import this module before the jobs are ready. */
const ownQueue = () => (queue ??= new PostgresJobQueue(new JobCatalog([pathFinderJobDefinition])));
const cacheKey = Symbol.for("crm.pathFinderPlans");
const shared = globalThis as typeof globalThis & {
  [cacheKey]?: Map<string, { until: number; plans: Promise<Plan[]> }>;
};
shared[cacheKey] ??= new Map();
const cache = shared[cacheKey];
const CACHE_MS = 5_000;
export const invalidatePathFinder = (orgId: string) => {
  cache.delete(orgId);
};

async function plansFor(ctx: OrgContext): Promise<Plan[]> {
  const cached = cache.get(ctx.orgId);
  if (cached && cached.until > Date.now()) return cached.plans;
  const plans = withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`
      SELECT v.finder_id, v.number, v.stages, p.tracking_since FROM path_finder_versions v
      JOIN path_finders p ON (p.organization_id, p.id) = (v.organization_id, v.finder_id)
      WHERE v.organization_id = ${ctx.orgId} AND p.status = 'active'
        AND (v.number = p.active_version OR EXISTS (
          SELECT 1 FROM path_finder_trails t WHERE t.organization_id = v.organization_id
            AND t.finder_id = v.finder_id AND t.version = v.number AND NOT t.closed
            AND t.entered_at >= now() - interval '12 months')
          OR EXISTS (SELECT 1 FROM path_finder_versions next
            WHERE next.organization_id = v.organization_id AND next.finder_id = v.finder_id
              AND next.number = v.number + 1 AND next.started_at >= now() - interval '1 hour'))`),
    ).map((row) => ({
      finderId: String(row.finder_id),
      version: Number(row.number),
      stages: row.stages as TrackingStage[],
      trackingSince: iso(row.tracking_since) as string,
    })),
  );
  if (cache.size >= 10_000) cache.clear();
  cache.set(ctx.orgId, { until: Date.now() + CACHE_MS, plans });
  plans.catch(() => {
    if (cache.get(ctx.orgId)?.plans === plans) invalidatePathFinder(ctx.orgId);
  });
  return plans;
}

function readReference(value: unknown): RecordReference[] {
  return isJsonObject(value) && typeof value.id === "string" && typeof value.module === "string"
    ? [{ module: value.module, id: value.id }]
    : [];
}

const unavailable = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  ["not_found", "permission_denied", "forbidden"].includes(String(error.code));

export function createPathFinderTracker(readerFor: ReaderFor, jobs?: JobQueue) {
  async function capture(ctx: OrgContext, event: TouchpointEvent) {
    const plans = (await plansFor(ctx)).filter((plan) => plan.trackingSince <= event.occurredAt);
    if (!plans.length) return;
    const relevant = plans.filter((plan) =>
      plan.stages.some((stage) =>
        stage.touchpoints.some(
          (point) => point.module === event.module && point.type === event.type,
        ),
      ),
    );
    if (!relevant.length && !event.conversion?.length) return;
    const module = await readerFor(ctx)
      .getModuleProjection(event.module)
      .catch((error) => {
        if (unavailable(error)) return undefined;
        throw error;
      });
    if (!module) return;
    const definitions = new Map(module.fields.map((field) => [field.apiName, field]));
    const layout = module.layoutId;
    const versions = relevant.flatMap(({ finderId, version, stages }) => {
      const observations = observeStages(ctx.orgId, stages, { ...event, layout }, definitions, {
        userId: ctx.userId,
        now: new Date(event.occurredAt),
        ...(ctx.orgTimeZone ? { timeZone: ctx.orgTimeZone } : {}),
      });
      return observations.length ? [{ finderId, version, stages: observations }] : [];
    });
    const facts: EventFacts = { versions };
    if (event.conversion?.length) {
      const names = new Set([
        ...DEFAULT_IDENTIFIERS,
        ...plans.flatMap(({ stages }) =>
          stages.flatMap(({ touchpoints }) =>
            touchpoints
              .filter(({ module }) => module === event.module)
              .flatMap(({ identifiers }) => identifiers),
          ),
        ),
      ]);
      names.delete("id");
      const keys = [
        ...new Set(
          [...names].flatMap((field) => {
            const key = identifierHash(
              ctx.orgId,
              event.module,
              field,
              event.record.fields[field],
              definitions.get(field)?.dataType === "phone",
            );
            return key ? [key] : [];
          }),
        ),
      ];
      facts.conversion = { targets: event.conversion, keys };
    }
    if (!versions.length && !facts.conversion?.keys.length) return;
    const eventId = jobKey("path-finder", event.id, event.type, event.module, event.record.id);
    await withOrg(ctx, async (tx) => {
      const inserted = rowsOf(
        await tx.execute(sql`INSERT INTO path_finder_events
        (organization_id, id, occurred_at, record_module, record_id, facts)
        VALUES (${ctx.orgId}, ${eventId}, ${event.occurredAt}, ${event.module},
          ${event.record.id}, ${JSON.stringify(facts)}::jsonb)
        ON CONFLICT DO NOTHING RETURNING id`),
      );
      if (!inserted.length) return;
      await (jobs ?? ownQueue()).enqueue(
        { organizationId: ctx.orgId },
        {
          kind: pathFinderJobDefinition.kind,
          payloadVersion: pathFinderJobDefinition.version,
          payload: { eventId },
          idempotencyKey: eventId,
          runAt: Date.now() + 250,
        },
      );
    });
  }

  async function captureReferences(
    ctx: OrgContext,
    event: Pick<TouchpointEvent, "id" | "type" | "occurredAt">,
    refs: readonly RecordReference[],
  ) {
    if (!(await plansFor(ctx)).length) return;
    const reader = readerFor(ctx);
    const distinct = new Map(refs.map((ref) => [JSON.stringify([ref.module, ref.id]), ref]));
    for (const { module, id } of distinct.values()) {
      const record = await reader.get(module, id).catch((error) => {
        if (unavailable(error)) return undefined;
        throw error;
      });
      if (record) await capture(ctx, { ...event, module, record });
    }
  }

  async function write(ctx: OrgContext, event: RecordWriteEvent) {
    if (!(await plansFor(ctx)).length) return;
    const { module, record, previous, conversion } = event;
    const id = event.eventId ?? randomUUID();
    const occurredAt = event.occurredAt ?? new Date().toISOString();
    if (conversion) {
      await capture(ctx, { id, occurredAt, module, record, type: "record_conversion", conversion });
      return;
    }
    await capture(ctx, {
      id,
      occurredAt,
      module,
      record,
      type: event.kind === "create" ? "record_create" : "record_edit",
    });
    if (module !== "Calls") return;
    const type = completedCall(record);
    if (!type || type === completedCall(previous)) return;
    await capture(ctx, { id, occurredAt, module, record, type });
    await captureReferences(ctx, { id, occurredAt, type }, [
      ...readReference(record.fields.Who_Id),
      ...readReference(record.fields.What_Id),
    ]);
  }

  return {
    capture,
    captureReferences,
    observer(ctx: OrgContext): RecordWriteObserver {
      return {
        assertEditable: async () => {},
        afterWrite: (event) => write(ctx, event),
        afterDelete: ({ module, ids }) =>
          withOrg(ctx, (tx) =>
            unlinkPathFinderRecords(
              tx,
              ctx.orgId,
              ids.map((id) => ({ module, id })),
            ),
          ),
      };
    },
  };
}

function completedCall(record?: RecordData): Touchpoint | undefined {
  if (record?.fields.Call_Type === "Inbound") return "incoming_call";
  if (record?.fields.Call_Type === "Outbound" && record.fields.Outgoing_Call_Status === "Completed")
    return "outgoing_call";
  return undefined;
}

const lock = (tx: Transaction, orgId: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`path-finder:${orgId}`}, 0))`);
const array = (values: readonly string[]) =>
  sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
const cutoff = sql`now() - interval '12 months'`;
const tombstone = (orgId: string, { module, id }: RecordReference) =>
  identityKey(orgId, `unlink:${module}`, id);

export async function unlinkPathFinderRecords(
  tx: Transaction,
  orgId: string,
  refs: readonly RecordReference[],
  email = "",
): Promise<void> {
  if (refs.length === 0 && !email) return;
  await lock(tx, orgId);
  const pairs = sql`jsonb_to_recordset(${JSON.stringify(refs)}::jsonb) AS r(module text, id text)`;
  const key = email ? identifierHash(orgId, "", "Email", email) : undefined;
  if (refs.length) {
    await tx.execute(sql`INSERT INTO path_finder_events (organization_id, id, occurred_at)
      SELECT ${orgId}, t.id, clock_timestamp()
      FROM unnest(${array(refs.map((ref) => tombstone(orgId, ref)))}) AS t(id)
      ON CONFLICT (organization_id, id) DO UPDATE SET occurred_at = excluded.occurred_at`);
  }
  await tx.execute(sql`UPDATE path_finder_trails t SET identifiers = '{}'
    WHERE t.organization_id = ${orgId} AND
      (${key ?? null} = ANY(t.identifiers) OR EXISTS (
        SELECT 1 FROM path_finder_visits v JOIN ${pairs}
          ON (v.record_module, v.record_id) = (r.module, r.id)
        WHERE v.organization_id = t.organization_id AND v.trail_id = t.id AND v.event_id = t.latest_event))`);
  await tx.execute(sql`UPDATE path_finder_visits v SET record_module = NULL, record_id = NULL
    FROM ${pairs} WHERE v.organization_id = ${orgId}
      AND (v.record_module, v.record_id) = (r.module, r.id)`);
  await tx.execute(sql`UPDATE path_finder_events e SET facts = NULL, record_module = NULL, record_id = NULL
    FROM ${pairs} WHERE e.organization_id = ${orgId}
      AND (e.record_module, e.record_id) = (r.module, r.id)`);
  await tx.execute(sql`DELETE FROM path_finder_conversion_keys k WHERE k.organization_id = ${orgId}
    AND (${key ?? null} = ANY(k.identifiers) OR EXISTS (SELECT 1 FROM ${pairs}
      WHERE (r.module, r.id) = (k.record_module, k.record_id) OR (r.module = 'Leads' AND r.id = k.lead_id)))`);
}

interface PendingEvent {
  id: string;
  order: string;
  occurredAt: string;
  module: string;
  recordId: string;
  facts: EventFacts;
}

async function processEvent(tx: Transaction, orgId: string, event: PendingEvent, timeZone: string) {
  const { id, order, occurredAt, module, recordId, facts } = event;
  if (
    rowsOf(
      await tx.execute(sql`SELECT 1 FROM path_finder_events
    WHERE organization_id = ${orgId} AND id = ${tombstone(orgId, { module, id: recordId })}
      AND occurred_at >= ${occurredAt}`),
    ).length
  )
    return;

  if (facts.conversion?.keys.length) {
    for (const ref of facts.conversion.targets) {
      await tx.execute(sql`INSERT INTO path_finder_conversion_keys
        (organization_id, record_module, record_id, lead_id, identifiers, occurred_at)
        SELECT ${orgId}, ${ref.module}, ${ref.id}, ${recordId}, ${array(facts.conversion.keys)}, ${occurredAt}
        WHERE NOT EXISTS (SELECT 1 FROM path_finder_events WHERE organization_id = ${orgId}
          AND id = ${tombstone(orgId, ref)} AND occurred_at >= ${occurredAt})
        ON CONFLICT DO NOTHING`);
    }
  }
  if (!facts.versions.length) return;
  const inherited = rowsOf(
    await tx.execute(sql`SELECT DISTINCT unnest(identifiers) AS key
    FROM path_finder_conversion_keys WHERE organization_id = ${orgId}
      AND record_module = ${module} AND record_id = ${recordId} AND occurred_at <= ${occurredAt}
      AND occurred_at >= ${cutoff}`),
  ).map((row) => String(row.key));
  const day = sql`(${occurredAt}::timestamptz AT TIME ZONE ${timeZone})::date`;
  await tx.execute(sql`INSERT INTO path_finder_daily (organization_id, day) VALUES (${orgId}, ${day})
    ON CONFLICT DO NOTHING`);

  const configs = new Map<string, VersionFacts[]>();
  for (const version of facts.versions)
    configs.set(version.finderId, [...(configs.get(version.finderId) ?? []), version]);
  for (const [finderId, versions] of [...configs].sort(([a], [b]) => a.localeCompare(b))) {
    const [finder] = rowsOf(
      await tx.execute(sql`SELECT active_version FROM path_finders
      WHERE organization_id = ${orgId} AND id = ${finderId} AND status = 'active'
        AND tracking_since <= ${occurredAt} FOR UPDATE`),
    );
    if (!finder) continue;
    const activeVersion = Number(finder.active_version);
    const versionsAndKeys = versions.flatMap(({ version, stages }) => {
      const matched = visitsForEvent(stages);
      const keys = [
        ...new Set(
          matched.flatMap((stage) =>
            stage.carriesConversion ? [...stage.keys, ...inherited] : stage.keys,
          ),
        ),
      ];
      return matched.length ? [{ version, stages: matched, keys }] : [];
    });
    if (!versionsAndKeys.length) continue;
    const locks = versionsAndKeys
      .flatMap(({ version, keys }) => keys.map((key) => `${orgId}:${finderId}:${version}:${key}`))
      .sort();
    if (locks.length)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(l.key, 0))
        FROM unnest(${array(locks)}) WITH ORDINALITY AS l(key, position) ORDER BY l.position`);

    const matches = versionsAndKeys.map(
      ({ version, keys }) => sql`(version = ${version} AND identifiers && ${array(keys)})`,
    );
    const [trail] = rowsOf(
      await tx.execute(sql`SELECT id, version FROM path_finder_trails
      WHERE organization_id = ${orgId} AND finder_id = ${finderId} AND NOT closed
        AND entered_at >= ${cutoff} AND entered_at <= ${occurredAt}
        AND (${sql.join(matches, sql` OR `)})
      ORDER BY entered_at DESC, latest_order DESC, id DESC LIMIT 1`),
    );
    const [atEvent] = rowsOf(
      await tx.execute(sql`SELECT number FROM path_finder_versions
      WHERE organization_id = ${orgId} AND finder_id = ${finderId}
        AND number <= ${activeVersion} AND started_at <= ${occurredAt}
      ORDER BY number DESC LIMIT 1`),
    );
    const version = versionsAndKeys.find(
      ({ version }) => version === Number(trail?.version ?? atEvent?.number),
    );
    if (!version) continue;
    const { stages } = version;
    const [daily] = rowsOf(
      await tx.execute(sql`UPDATE path_finder_daily SET
        trails = trails + ${trail ? 0 : 1}, visits = visits + ${stages.length}
      WHERE organization_id = ${orgId} AND day = ${day}
        AND (${Boolean(trail)} OR trails < 50000) AND visits + ${stages.length} <= 100000
      RETURNING day`),
    );
    if (!daily) {
      await tx.execute(sql`UPDATE path_finder_daily SET limited = true
        WHERE organization_id = ${orgId} AND day = ${day}`);
      continue;
    }
    const last = stages[stages.length - 1];
    if (!last) continue;
    const latestKeys = last.end
      ? []
      : [...new Set(last.carriesConversion ? [...last.keys, ...inherited] : last.keys)];
    const [updated] = rowsOf(
      await tx.execute(
        trail
          ? sql`
      UPDATE path_finder_trails SET entered_at = ${occurredAt}, closed = ${last.end},
        latest_event = ${id}, latest_order = ${order}, identifiers = ${array(latestKeys)}
      WHERE organization_id = ${orgId} AND id = ${String(trail.id)} RETURNING id`
          : sql`
      INSERT INTO path_finder_trails
        (organization_id, finder_id, version, started_at, entered_at, closed, latest_event, latest_order, identifiers)
      VALUES (${orgId}, ${finderId}, ${version.version}, ${occurredAt}, ${occurredAt}, ${last.end},
        ${id}, ${order}, ${array(latestKeys)}) RETURNING id`,
      ),
    );
    if (!updated) throw new Error("PathFinder trail was not stored.");
    await tx.execute(sql`INSERT INTO path_finder_visits
      (organization_id, trail_id, event_id, event_order, position, occurred_at, stage_id, stage_name, record_module, record_id)
      VALUES ${sql.join(
        stages.map(
          (stage, index) => sql`(${orgId}, ${String(updated.id)}, ${id},
        ${order}, ${index}, ${occurredAt}, ${stage.id}, ${stage.name}, ${module}, ${recordId})`,
        ),
        sql`, `,
      )}`);
  }
}

const EVENT_BATCH_SIZE = 100;

export async function processPathFinderEvents(
  ctx: OrgContext,
  through: string,
  checkpoint?: () => Promise<void>,
): Promise<void> {
  let count = EVENT_BATCH_SIZE;
  while (count === EVENT_BATCH_SIZE) {
    await checkpoint?.();
    count = await withOrg(ctx, async (tx) => {
      await lock(tx, ctx.orgId);
      const events = rowsOf(
        await tx.execute(sql`SELECT e.* FROM path_finder_events e
        JOIN path_finder_events job ON job.organization_id = e.organization_id AND job.id = ${through}
        WHERE e.organization_id = ${ctx.orgId} AND e.facts IS NOT NULL AND e.occurred_at >= ${cutoff}
          AND (e.occurred_at, e.event_order) <= (job.occurred_at, job.event_order)
        ORDER BY e.occurred_at, e.event_order LIMIT ${EVENT_BATCH_SIZE}`),
      );
      for (const row of events)
        await processEvent(
          tx,
          ctx.orgId,
          {
            id: String(row.id),
            order: String(row.event_order),
            occurredAt: iso(row.occurred_at),
            module: String(row.record_module),
            recordId: String(row.record_id),
            facts: row.facts as EventFacts,
          },
          ctx.orgTimeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE,
        );
      if (events.length)
        await tx.execute(sql`UPDATE path_finder_events SET facts = NULL, record_module = NULL, record_id = NULL
          WHERE organization_id = ${ctx.orgId} AND id = ANY(${array(events.map(({ id }) => String(id)))})`);
      return events.length;
    });
  }
}

export const pathFinderJobHandler: JobHandler = {
  kind: pathFinderJobDefinition.kind,
  version: pathFinderJobDefinition.version,
  isCurrent: async () => true,
  async run({ job, checkpoint }) {
    await checkpoint();
    await processPathFinderEvents(
      await organizationSystemContext(job.organizationId),
      job.payload.eventId ?? "",
      checkpoint,
    );
  },
};

export async function prunePathFinder(orgId: string): Promise<void> {
  await withOrg(systemOrgContext(orgId), async (tx) => {
    await lock(tx, orgId);
    await tx.execute(
      sql`DELETE FROM path_finder_trails WHERE organization_id = ${orgId} AND entered_at < ${cutoff}`,
    );
    await tx.execute(
      sql`DELETE FROM path_finder_visits WHERE organization_id = ${orgId} AND occurred_at < ${cutoff}`,
    );
    await tx.execute(
      sql`DELETE FROM path_finder_events WHERE organization_id = ${orgId} AND occurred_at < ${cutoff}`,
    );
    await tx.execute(
      sql`DELETE FROM path_finder_conversion_keys WHERE organization_id = ${orgId} AND occurred_at < ${cutoff}`,
    );
    await tx.execute(sql`DELETE FROM path_finder_daily WHERE organization_id = ${orgId}
      AND day <= current_date - 2`);
  });
}
