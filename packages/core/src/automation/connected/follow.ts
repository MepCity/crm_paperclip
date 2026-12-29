import { sql } from "drizzle-orm";
import { iso, isoOrNull, type Row, rowsOf } from "../../approvals/shared";
import type { FieldDefinition, RecordData } from "../../records/contract";
import type { WorkflowConnection } from "../../records/record-links";
import type { RecordWriteEvent } from "../../records/write-observer";
import type { Transaction } from "../../tenancy/types";
import { automationTx } from "../database";
import { resolveActions } from "../library";
import type { RuleCriteria } from "../pattern";
import { changedFields } from "../records";
import { askedSql } from "../rows";
import { NO_RULES } from "../types";
import {
  CONNECTED_LIMITS,
  type ConnectedDefinition,
  type ConnectedTrigger,
  type ConnectedWorkflow,
  connectedStep,
  readStep,
} from "./model";

export const connectedRow = (row: Row): ConnectedWorkflow => ({
  id: String(row.id),
  revision: Number(row.revision),
  name: String(row.name),
  description: String(row.description),
  module: String(row.module),
  active: row.active === true,
  draft: (row.draft as ConnectedDefinition | null) ?? null,
  published: (row.published as ConnectedDefinition | null) ?? null,
  publishedAt: isoOrNull(row.published_at),
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});

/** What the engine lends: how it reads records, tests conditions and counts a chain. */
export interface ConnectedHost {
  now(): Date;
  fields(module: string): Promise<readonly FieldDefinition[]>;
  /** Null when the record is gone. */
  get(module: string, id: string): Promise<RecordData | null>;
  matcher(
    module: string,
    userId: string,
  ): Promise<(record: RecordData, criteria: RuleCriteria | null) => boolean>;
  /** Null: the change started too much already. Otherwise whether this run must be skipped. */
  room(
    tx: Transaction,
    chain: { rootId: string; path: readonly string[] },
  ): Promise<{ stopped: boolean } | null>;
}

const isReference = (value: unknown): value is { module: string; id: string } =>
  typeof value === "object" && value !== null && "module" in value && "id" in value;

/** Adds a record to a group; a record that is in one already stays there. */
export const joinGroup = (
  tx: Transaction,
  orgId: string,
  {
    workflowId,
    module,
    recordId,
    groupId,
  }: Record<"workflowId" | "module" | "recordId" | "groupId", string>,
) =>
  tx.execute(sql`INSERT INTO connected_records
      (organization_id, workflow_id, module, record_id, group_id)
    VALUES (${orgId}, ${workflowId}, ${module}, ${recordId}, ${groupId})
    ON CONFLICT (organization_id, workflow_id, module, record_id) DO NOTHING`);

/** The group of a record, which a new record gets or joins here; null when it has none. */
async function groupOf(
  orgId: string,
  workflow: ConnectedWorkflow,
  event: RecordWriteEvent,
  path: readonly string[],
): Promise<string | null> {
  const { module, record } = event;
  return automationTx(orgId, async (tx) => {
    const own = async () => {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT group_id FROM connected_records
          WHERE organization_id = ${orgId} AND workflow_id = ${workflow.id}
            AND module = ${module} AND record_id = ${record.id}`),
      );
      return row ? String(row.group_id) : null;
    };
    if (event.kind !== "create") return own();
    const join = async (groupId: string) => {
      await joinGroup(tx, orgId, {
        workflowId: workflow.id,
        module,
        recordId: record.id,
        groupId,
      });
      return own();
    };
    // Made by this workflow itself just now.
    const step = readStep(path.at(-1));
    if (step?.workflow === workflow.id) return join(step.group);
    if (module === workflow.module) return join(crypto.randomUUID());
    // Made by somebody for a record that takes part.
    const named = Object.values(record.fields).flat().filter(isReference);
    if (!named.length) return null;
    const [parent] = rowsOf(
      await tx.execute(sql`SELECT c.group_id FROM connected_records c
        JOIN jsonb_to_recordset(${JSON.stringify(
          named.map(({ module: of, id }, place) => ({ of, id, place })),
        )}::jsonb) AS named(of text, id text, place integer)
          ON c.module = named.of AND c.record_id = named.id
        WHERE c.organization_id = ${orgId} AND c.workflow_id = ${workflow.id}
        ORDER BY named.place LIMIT 1`),
    );
    return parent ? join(String(parent.group_id)) : null;
  });
}

export async function membersOf(
  orgId: string,
  { workflow, group }: { workflow: string; group: string },
  module: string,
): Promise<string[]> {
  return automationTx(orgId, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT record_id FROM connected_records
        WHERE organization_id = ${orgId} AND workflow_id = ${workflow} AND group_id = ${group}
          AND module = ${module} ORDER BY created_at, record_id LIMIT ${CONNECTED_LIMITS.records}`),
    ).map((row) => String(row.record_id)),
  );
}

/** The records that take part in a connected workflow together with this one. */
export async function sameGroup(
  orgId: string,
  module: string,
  recordId: string,
): Promise<WorkflowConnection[]> {
  return automationTx(orgId, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT other.module, other.record_id, w.name, other.created_at
        FROM connected_records own
        JOIN connected_records other ON other.organization_id = own.organization_id
          AND other.workflow_id = own.workflow_id AND other.group_id = own.group_id
          AND (other.module, other.record_id) <> (own.module, own.record_id)
        JOIN connected_workflows w
          ON w.organization_id = own.organization_id AND w.id = own.workflow_id
        WHERE own.organization_id = ${orgId} AND own.module = ${module}
          AND own.record_id = ${recordId}
        ORDER BY other.created_at DESC, other.record_id LIMIT 1000`),
    ).map((row) => ({
      module: String(row.module),
      id: String(row.record_id),
      workflow: String(row.name),
      connectedTime: iso(row.created_at),
    })),
  );
}

const startedBy = (trigger: ConnectedTrigger, event: "create" | "edit", changed: Set<string>) => {
  if (trigger.on === "field") return event === "edit" && changed.has(trigger.field ?? "");
  if (event === "create") return trigger.on !== "edit";
  return trigger.on !== "create" && changed.size > 0;
};

/**
 * What one write means for the published connected workflows: a new record joins the group it
 * belongs to, and every trigger it meets gets a run. Returns the ids of the new runs.
 */
export async function followConnected(
  host: ConnectedHost,
  orgId: string,
  event: RecordWriteEvent,
  source: { key: string; userId: string; chain: { rootId: string; path: readonly string[] } },
): Promise<string[]> {
  const workflows = await automationTx(orgId, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT * FROM connected_workflows WHERE organization_id = ${orgId}
        AND active AND published @> ${JSON.stringify({ modules: [{ module: event.module }] })}::jsonb
        ORDER BY created_at, id`),
    ).map(connectedRow),
  );
  if (!workflows.length) return [];
  const { chain, key } = source;
  if (chain.path.includes(NO_RULES)) return [];
  const fields = await host.fields(event.module);
  const changed =
    event.kind === "edit"
      ? changedFields(fields, event.previous?.fields ?? {}, event.record.fields)
      : new Set<string>();
  const stored: string[] = [];
  for (const workflow of workflows) {
    const group = await groupOf(orgId, workflow, event, chain.path);
    if (!group) continue;
    const triggers =
      workflow.published?.modules.find(({ module }) => module === event.module)?.triggers ?? [];
    const actor = source.userId || workflow.updatedBy;
    for (const [index, trigger] of triggers.entries()) {
      // Like a rule, a trigger has one turn in a chain of changes.
      const own = `trigger:${trigger.id}`;
      if (!startedBy(trigger, event.kind, changed) || chain.path.includes(own)) continue;
      const matches = await host.matcher(event.module, actor);
      if (!matches(event.record, trigger.criteria as RuleCriteria | null)) continue;
      if (!(await othersMatch(host, orgId, workflow.id, group, trigger, actor))) continue;
      const path = [...chain.path, own, connectedStep(workflow.id, group)];
      const id = await automationTx(orgId, async (tx) => {
        const room = await host.room(tx, chain);
        if (!room) return null;
        const { stopped } = room;
        const now = host.now().toISOString();
        const actions = await resolveActions(tx, orgId, trigger.actions);
        const [row] = rowsOf(
          await tx.execute(sql`INSERT INTO automation_runs (organization_id, event_key,
              connected_id, rule_name, module, record_id, record_label, trigger, branch, status,
              reason, actions, actor_user_id, root_id, path, created_at, finished_at, asked_at)
            VALUES (${orgId}, ${`${key}:${trigger.id}`}, ${workflow.id}, ${workflow.name},
              ${event.module}, ${event.record.id}, ${event.label || event.record.id},
              ${trigger.on === "field" ? "field" : event.kind}, ${index},
              ${stopped ? "skipped" : "pending"}, ${stopped ? "loop_limit" : null},
              ${JSON.stringify(actions)}::jsonb, ${actor}, ${chain.rootId},
              ${JSON.stringify(path)}::jsonb, ${now}::timestamptz,
              ${stopped ? now : null}::timestamptz, ${askedSql(event.askedAt)})
            ON CONFLICT (organization_id, event_key, connected_id) WHERE connected_id IS NOT NULL
            DO NOTHING RETURNING id`),
        );
        return row && !stopped ? String(row.id) : null;
      });
      if (id) stored.push(id);
    }
  }
  return stored;
}

/** "All" of no records is no match: nobody can say yet what the other module holds. */
async function othersMatch(
  host: ConnectedHost,
  orgId: string,
  workflow: string,
  group: string,
  { others }: ConnectedTrigger,
  actor: string,
): Promise<boolean> {
  for (const { module, match, criteria } of others) {
    const matches = await host.matcher(module, actor);
    const met: boolean[] = [];
    for (const id of await membersOf(orgId, { workflow, group }, module)) {
      const record = await host.get(module, id);
      if (record) met.push(matches(record, criteria as RuleCriteria));
    }
    if (!met.length || !(match === "all" ? met.every(Boolean) : met.some(Boolean))) return false;
  }
  return true;
}
