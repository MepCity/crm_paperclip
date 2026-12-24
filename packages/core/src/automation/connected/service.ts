import { sql } from "drizzle-orm";
import { assertSetupOpen, closedSetups } from "../../access/team-setup";
import { isUuid, pgCode, requireProcessAdmin, rowsOf } from "../../approvals/shared";
import { ConflictError, errorText, isAppError, NotFoundError, ValidationError } from "../../errors";
import { EmailTemplateStore } from "../../mail/templates";
import type { FieldDefinition } from "../../records/contract";
import { withOrg } from "../../tenancy";
import type { OrgContext, Transaction } from "../../tenancy/types";
import { checkSaved, checkTemplates, templateIds } from "../action-checks";
import { type ActionItem, type AutomationRun, isAutomationModule } from "../model";
import { runRow } from "../rows";
import { finish, parse } from "../validate";
import { connectedProblems } from "./check";
import { connectedRow } from "./follow";
import {
  CONNECTED_LIMITS,
  type ConnectedDefinition,
  type ConnectedWorkflow,
  connectedDefinitionSchema,
  connectedHeadSchema,
  emptyConnected,
  NOTIFY_KINDS,
} from "./model";

export interface ListedConnected extends ConnectedWorkflow {
  /** Processes that have begun, one for each primary record. */
  groups: number;
}

const missing = () =>
  new NotFoundError(errorText("connectedNotFound", "Connected workflow not found."));
const stale = () =>
  new ConflictError(
    errorText("savedActionChanged", "Somebody else changed this in the meantime. Reload the page."),
  );

const itemsOf = (definition: ConnectedDefinition | null) =>
  (definition?.modules ?? []).flatMap(({ module, triggers }, index) =>
    triggers.flatMap(({ actions }, position) =>
      actions.flatMap((action, place) =>
        action.kind === "create_record" || action.kind === "update_records"
          ? []
          : [
              {
                module,
                action: action as ActionItem,
                at: `modules.${index}.triggers.${position}.actions.${place}`,
                only: NOTIFY_KINDS,
              },
            ],
      ),
    ),
  );

/** Every module a workflow connects, as it runs and as it is being edited. */
export const modulesOf = ({ module, published, draft }: ConnectedWorkflow): string[] => [
  module,
  ...[published, draft].flatMap((version) => version?.modules.map((part) => part.module) ?? []),
];

/** Setup of connected workflows (ADR 0038). Every call checks the caller's profile. */
export class ConnectedWorkflows {
  constructor(
    private readonly options: {
      fields: (ctx: OrgContext, module: string) => Promise<readonly FieldDefinition[]>;
    },
  ) {}

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await withOrg(ctx, async (tx) => {
        await requireProcessAdmin(tx, ctx);
        return work(tx);
      });
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ name: ["taken"] });
      throw error;
    }
  }

  private async row(tx: Transaction, ctx: OrgContext, id: string, revision?: number) {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`SELECT * FROM connected_workflows
            WHERE organization_id = ${ctx.orgId} AND id = ${id} FOR UPDATE`),
        )
      : [];
    if (!row) throw missing();
    const workflow = connectedRow(row);
    await assertSetupOpen(ctx, modulesOf(workflow), missing);
    if (revision !== undefined && workflow.revision !== revision) throw stale();
    return workflow;
  }

  async list(ctx: OrgContext): Promise<ListedConnected[]> {
    const closed = await closedSetups(ctx);
    const listed = await this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT w.*, (SELECT count(DISTINCT c.group_id) FROM connected_records c
            WHERE c.organization_id = w.organization_id AND c.workflow_id = w.id) AS groups
          FROM connected_workflows w WHERE w.organization_id = ${ctx.orgId}
          ORDER BY lower(w.name), w.id`),
      ).map((row) => ({ ...connectedRow(row), groups: Number(row.groups) })),
    );
    return listed.filter((workflow) => !modulesOf(workflow).some((module) => closed.has(module)));
  }

  get(ctx: OrgContext, id: string): Promise<ConnectedWorkflow> {
    return this.managed(ctx, (tx) => this.row(tx, ctx, id));
  }

  /** An empty draft; a module can be the primary one of a single workflow. */
  async create(
    ctx: OrgContext,
    input: { name: string; description: string; module: string },
  ): Promise<ConnectedWorkflow> {
    const head = parse(connectedHeadSchema, input);
    await assertSetupOpen(ctx, [input.module], () => new ValidationError({ module: ["invalid"] }));
    if (!isAutomationModule(input.module)) throw new ValidationError({ module: ["invalid"] });
    return this.managed(ctx, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`connected:${ctx.orgId}`}, 0))`,
      );
      const taken = rowsOf(
        await tx.execute(
          sql`SELECT module FROM connected_workflows WHERE organization_id = ${ctx.orgId}`,
        ),
      );
      if (taken.some(({ module }) => module === input.module))
        throw new ValidationError({ module: ["taken"] });
      if (taken.length >= CONNECTED_LIMITS.workflows)
        throw new ConflictError(
          errorText(
            "connectedLimit",
            `There can be ${CONNECTED_LIMITS.workflows} connected workflows at most.`,
            { count: CONNECTED_LIMITS.workflows },
          ),
        );
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO connected_workflows
            (organization_id, name, description, module, draft, created_by, updated_by)
          VALUES (${ctx.orgId}, ${head.name}, ${head.description}, ${input.module},
            ${JSON.stringify(emptyConnected(input.module))}::jsonb, ${ctx.userId}, ${ctx.userId})
          RETURNING *`),
      );
      return connectedRow(row ?? {});
    });
  }

  /** Stores what is being edited; what runs stays as it was published. */
  async saveDraft(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
  ): Promise<ConnectedWorkflow> {
    return this.store(ctx, id, revision, input, false);
  }

  /** Puts a version to work and switches the workflow on. */
  async publish(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
  ): Promise<ConnectedWorkflow> {
    return this.store(ctx, id, revision, input, true);
  }

  private async store(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
    publish: boolean,
  ): Promise<ConnectedWorkflow> {
    const head = parse(connectedHeadSchema, input.head);
    const definition = parse(connectedDefinitionSchema, input.definition);
    await assertSetupOpen(
      ctx,
      definition.modules.map(({ module }) => module),
      () => new ValidationError({ modules: ["invalid"] }),
    );
    const current = await this.get(ctx, id);
    if (publish) {
      const fields = new Map(
        await Promise.all(
          definition.modules.map(async ({ module }) => {
            const list = await this.options.fields(ctx, module).catch((error) => {
              if (error instanceof NotFoundError) return null;
              throw error;
            });
            return [
              module,
              list && isAutomationModule(module)
                ? new Map(list.map((field) => [field.apiName, field]))
                : null,
            ] as const;
          }),
        ),
      );
      finish(connectedProblems(definition, current.module, (module) => fields.get(module) ?? null));
    } else if (definition.modules[0]?.module !== current.module)
      throw new ValidationError({ "modules.0": ["primary"] });
    const items = itemsOf(definition);
    const own = templateIds(items.map(({ action }) => action)).size
      ? new Set((await new EmailTemplateStore(ctx).list()).map((template) => template.id))
      : new Set<string>();
    return this.managed(ctx, async (tx) => {
      const { published, draft } = await this.row(tx, ctx, id, revision);
      const before = [...itemsOf(published), ...itemsOf(draft)].map(({ action }) => action);
      const kept = templateIds(before);
      // A draft names saved actions too: they must not vanish while it waits.
      for (const item of items) {
        await checkSaved(tx, ctx, item.module, [item], before);
        if (publish)
          await checkTemplates(tx, ctx, item.module, [item], (t) => own.has(t) || kept.has(t));
      }
      const json = JSON.stringify(definition);
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE connected_workflows SET name = ${head.name},
            description = ${head.description}, revision = revision + 1,
            updated_by = ${ctx.userId}, updated_at = now(),
            ${
              publish
                ? sql`published = ${json}::jsonb, draft = NULL, published_at = now(), active = true`
                : sql`draft = ${json}::jsonb`
            }
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
      );
      return connectedRow(row ?? {});
    });
  }

  /** Goes back to what was published. */
  discardDraft(ctx: OrgContext, id: string, revision: number): Promise<ConnectedWorkflow> {
    return this.managed(ctx, async (tx) => {
      const { published } = await this.row(tx, ctx, id, revision);
      if (!published) throw stale();
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE connected_workflows SET draft = NULL, revision = revision + 1
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
      );
      return connectedRow(row ?? {});
    });
  }

  /** Off, nothing new joins or starts; what is connected stays for the day it is on again. */
  setActive(ctx: OrgContext, id: string, active: boolean): Promise<ConnectedWorkflow> {
    return this.managed(ctx, async (tx) => {
      const { published } = await this.row(tx, ctx, id);
      if (active && !published)
        throw new ConflictError(
          errorText("connectedUnpublished", "Publish the workflow before you switch it on."),
        );
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE connected_workflows SET active = ${active},
            revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
      );
      return connectedRow(row ?? {});
    });
  }

  /** Deletes the workflow, its connections and its log; the records stay. */
  remove(ctx: OrgContext, id: string): Promise<ConnectedWorkflow> {
    return this.managed(ctx, async (tx) => {
      const workflow = await this.row(tx, ctx, id);
      await tx.execute(sql`DELETE FROM connected_workflows
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return workflow;
    });
  }

  /** What the workflow did, the newest first. */
  async runs(ctx: OrgContext, id: string, limit = 50): Promise<AutomationRun[]> {
    // A workflow that is not there, or belongs to a closed team module, has done nothing.
    const found = await this.get(ctx, id).catch((error: unknown) => {
      if (isAppError(error) && error.code === "not_found") return null;
      throw error;
    });
    return this.managed(ctx, async (tx) =>
      found
        ? rowsOf(
            await tx.execute(sql`SELECT * FROM automation_runs
              WHERE organization_id = ${ctx.orgId} AND connected_id = ${id}
              ORDER BY created_at DESC, id DESC LIMIT ${limit}`),
          ).map((row) => runRow(row))
        : [],
    );
  }
}
