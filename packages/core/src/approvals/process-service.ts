import { sql } from "drizzle-orm";
import type { z } from "zod";
import { getAccessSnapshot } from "../access/context";
import { assertSetupOpen, openSetups } from "../access/team-setup";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import type {
  Criteria,
  FieldDefinition,
  FieldValue,
  ModuleMetadataReader,
  RecordInput,
} from "../records/contract";
import { validateCriteria } from "../records/fixture/query";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { iso, isUuid, nameConflict, pgCode, type Row, requireProcessAdmin, rowsOf } from "./shared";
import {
  APPROVAL_OPEN_STATUSES,
  type ApprovalProcess,
  type ApproverOptions,
  type CreateProcessInput,
  createProcessSchema,
  type ProcessKind,
  type UpdateProcessInput,
  updateProcessSchema,
} from "./types";

const OPEN_SQL = sql.raw(`('${APPROVAL_OPEN_STATUSES.join("','")}')`);

export function mapProcess(row: Row): ApprovalProcess {
  return {
    id: String(row.id),
    kind: row.kind as ProcessKind,
    name: String(row.name),
    module: String(row.module),
    trigger: row.trigger as ApprovalProcess["trigger"],
    criteria: row.criteria as ApprovalProcess["criteria"],
    steps: row.steps as ApprovalProcess["steps"],
    reviewFields: row.review_fields as string[],
    onApprove: row.on_approve as ApprovalProcess["onApprove"],
    onReject: row.on_reject as ApprovalProcess["onReject"],
    active: Boolean(row.active),
    position: Number(row.position),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length ? issue.path.map(String).join(".") : "body";
    fields[key] = [...(fields[key] ?? []), issue.message];
  }
  throw new ValidationError(fields);
}

/** Checks values against the module without writing a record (the record service's own rules). */
export interface FieldUpdateValidator {
  validateUpdate(module: string, input: RecordInput): Promise<void>;
}

type SetupReader = Partial<ModuleMetadataReader> & Partial<FieldUpdateValidator>;
type Definition = Pick<
  ApprovalProcess,
  "module" | "criteria" | "reviewFields" | "onApprove" | "onReject"
>;

function criteriaLeaves(criteria: Criteria): Extract<Criteria, { field: string }>[] {
  return "group" in criteria ? criteria.group.flatMap(criteriaLeaves) : [criteria];
}

type CacheEntry = { version: string; processes: ApprovalProcess[] };

/**
 * Process definitions (setup) and the per-organization cache of active processes.
 * The cache key is a version read from the table (row count and newest update), so
 * every process write invalidates it on every server instance.
 */
export class ProcessService {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly metadata?: (ctx: OrgContext) => SetupReader) {}

  async activeProcesses(tx: Transaction, orgId: string): Promise<ApprovalProcess[]> {
    const versionRows = rowsOf(
      await tx.execute(
        sql`SELECT count(*)::int AS n, max(updated_at) AS newest FROM approval_processes WHERE organization_id = ${orgId}`,
      ),
    );
    const row = versionRows[0];
    const version = `${row?.n ?? 0}:${row?.newest ? iso(row.newest) : ""}`;
    const hit = this.cache.get(orgId);
    if (hit && hit.version === version) return hit.processes;
    const processes = rowsOf(
      await tx.execute(
        sql`SELECT * FROM approval_processes WHERE organization_id = ${orgId} AND active AND deleted_at IS NULL
            ORDER BY position, created_at, id`,
      ),
    ).map(mapProcess);
    this.cache.set(orgId, { version, processes });
    return processes;
  }

  clearCache(): void {
    this.cache.clear();
  }

  async list(ctx: OrgContext, kind: ProcessKind): Promise<ApprovalProcess[]> {
    return withOrg(ctx, async (tx) => {
      await requireProcessAdmin(tx, ctx);
      const result = await tx.execute(
        sql`SELECT * FROM approval_processes WHERE organization_id = ${ctx.orgId} AND kind = ${kind}
              AND deleted_at IS NULL ORDER BY position, created_at, id`,
      );
      return openSetups(ctx, rowsOf(result).map(mapProcess));
    });
  }

  async get(ctx: OrgContext, kind: ProcessKind, id: string): Promise<ApprovalProcess> {
    if (!isUuid(id)) throw new NotFoundError();
    return withOrg(ctx, async (tx) => {
      await requireProcessAdmin(tx, ctx);
      return this.load(tx, ctx, kind, id);
    });
  }

  /**
   * Approver choices for the form. The access settings lists need other administrator rights,
   * and whoever may set up a process must be able to name its approvers.
   */
  async approverOptions(ctx: OrgContext): Promise<ApproverOptions> {
    return withOrg(ctx, async (tx) => {
      await requireProcessAdmin(tx, ctx);
      const refs = (rows: Row[]) =>
        rows.map((row) => ({ id: String(row.id), name: String(row.name ?? "") }));
      const users = rowsOf(
        await tx.execute(
          sql`SELECT u.id, u.name, u.email FROM memberships m JOIN users u ON u.id = m.user_id
              WHERE m.organization_id = ${ctx.orgId} ORDER BY lower(u.name), u.id`,
        ),
      );
      const roles = await tx.execute(
        sql`SELECT id, name FROM access_roles WHERE organization_id = ${ctx.orgId}
            ORDER BY lower(name), id`,
      );
      const groups = await tx.execute(
        sql`SELECT id, name FROM access_groups WHERE organization_id = ${ctx.orgId}
            ORDER BY lower(name), id`,
      );
      return {
        users: users.map((row) => ({
          id: String(row.id),
          name: String(row.name ?? ""),
          email: String(row.email ?? ""),
        })),
        roles: refs(rowsOf(roles)),
        groups: refs(rowsOf(groups)),
      };
    });
  }

  private async load(
    tx: Transaction,
    ctx: OrgContext,
    kind: ProcessKind,
    id: string,
  ): Promise<ApprovalProcess> {
    const row = rowsOf(
      await tx.execute(
        sql`SELECT * FROM approval_processes
            WHERE organization_id = ${ctx.orgId} AND kind = ${kind} AND id = ${id} AND deleted_at IS NULL`,
      ),
    )[0];
    if (!row) throw new NotFoundError();
    await assertSetupOpen(ctx, [String(row.module)], () => new NotFoundError());
    return mapProcess(row);
  }

  /**
   * Everything a process says about its module must exist and fit: a wrong field name would
   * otherwise surface only when an approver decides, and block the request for good.
   */
  private async assertDefinition(ctx: OrgContext, definition: Definition): Promise<void> {
    await assertSetupOpen(
      ctx,
      [definition.module],
      () => new ValidationError({ module: ["Choose an existing module."] }),
    );
    const reader = this.metadata?.(ctx);
    if (!reader?.getModuleProjection) return;
    let fields: readonly FieldDefinition[];
    try {
      fields = (await reader.getModuleProjection(definition.module)).fields;
    } catch {
      throw new ValidationError({ module: ["Choose an existing module."] });
    }
    const byName = new Map(fields.map((field) => [field.apiName, field]));
    const errors: Record<string, string[]> = {};
    if (definition.criteria.kind === "criteria")
      for (const [index, leaf] of criteriaLeaves(definition.criteria.criteria).entries()) {
        try {
          validateCriteria(leaf, byName);
        } catch {
          errors[`criteria.${index}`] = [`The condition on "${leaf.field}" is not valid.`];
        }
      }
    for (const [index, name] of definition.reviewFields.entries())
      if (!byName.has(name)) errors[`reviewFields.${index}`] = ["Choose an existing field."];
    for (const key of ["onApprove", "onReject"] as const) {
      const updates = definition[key];
      for (const [index, update] of updates.entries()) {
        if (!byName.has(update.field)) errors[`${key}.${index}`] = ["Choose an existing field."];
        else if (updates.findIndex((other) => other.field === update.field) !== index)
          errors[`${key}.${index}`] = ["Each field can be updated once."];
        else
          try {
            await reader.validateUpdate?.(definition.module, {
              [update.field]: update.value as FieldValue,
            });
          } catch (error) {
            if (!(error instanceof ValidationError)) throw error;
            errors[`${key}.${index}`] = Object.values(error.fieldErrors).flat();
          }
      }
    }
    if (Object.keys(errors).length) throw new ValidationError(errors);
  }

  /** Every approver a step names must exist in the organisation (MEP-1518). */
  private async assertApproverRefs(
    tx: Transaction,
    orgId: string,
    steps: ApprovalProcess["steps"],
  ): Promise<void> {
    for (const [index, step] of steps.entries()) {
      const { kind } = step.approvers;
      if (kind === "record_owner_manager") continue;
      // The two membership roles are named, every other approver is an id.
      const refs = [...new Set(step.approvers.refs)].filter(
        (ref) => !(kind === "roles" && (ref === "admin" || ref === "member")),
      );
      const valid = refs.filter(isUuid);
      const ids = sql`${`{${valid.join(",")}}`}::uuid[]`;
      const source =
        kind === "users"
          ? sql`SELECT user_id FROM memberships WHERE organization_id = ${orgId} AND user_id = ANY(${ids})`
          : kind === "roles"
            ? sql`SELECT id FROM access_roles WHERE organization_id = ${orgId} AND id = ANY(${ids})`
            : sql`SELECT id FROM access_groups WHERE organization_id = ${orgId} AND id = ANY(${ids})`;
      const found = valid.length ? rowsOf(await tx.execute(source)).length : 0;
      if (found !== refs.length)
        throw new ValidationError({
          [`steps.${index}.approvers.refs`]: [`Choose existing ${kind}.`],
        });
    }
  }

  /** Reviews are not made for team modules, as in the reference CRM (ADR 0046). */
  private async assertReviewable(ctx: OrgContext, kind: ProcessKind, module: string) {
    if (kind === "review" && (await getAccessSnapshot(ctx)).teamModules?.has(module))
      throw new ValidationError({
        module: [errorText("teamModuleReview", "Team modules do not support review processes.")],
      });
  }

  private shape(
    kind: ProcessKind,
    value: {
      steps: unknown[];
      reviewFields: string[];
      onApprove: unknown[];
      onReject: unknown[];
    },
  ): void {
    if (kind === "review") {
      if (value.steps.length !== 1)
        throw new ValidationError({ steps: ["A review process has exactly one reviewer step."] });
      if (value.reviewFields.length === 0)
        throw new ValidationError({ reviewFields: ["Choose at least one field to review."] });
    } else if (value.reviewFields.length > 0) {
      throw new ValidationError({ reviewFields: ["Only review processes list review fields."] });
    }
  }

  async create(
    ctx: OrgContext,
    kind: ProcessKind,
    rawInput: CreateProcessInput,
  ): Promise<ApprovalProcess> {
    const input = parseInput(createProcessSchema, rawInput);
    this.shape(kind, input);
    await this.assertReviewable(ctx, kind, input.module);
    await this.assertDefinition(ctx, input);
    try {
      return await withOrg(ctx, async (tx) => {
        await requireProcessAdmin(tx, ctx);
        await this.assertApproverRefs(tx, ctx.orgId, input.steps);
        const row = rowsOf(
          await tx.execute(
            sql`INSERT INTO approval_processes (organization_id, kind, name, module, trigger, criteria,
                  steps, review_fields, on_approve, on_reject, active, position, created_by, updated_by)
                VALUES (${ctx.orgId}, ${kind}, ${input.name}, ${input.module}, ${input.trigger},
                  ${JSON.stringify(input.criteria)}::jsonb, ${JSON.stringify(input.steps)}::jsonb,
                  ${JSON.stringify(input.reviewFields)}::jsonb, ${JSON.stringify(input.onApprove)}::jsonb,
                  ${JSON.stringify(input.onReject)}::jsonb, ${input.active},
                  (SELECT COALESCE(max(position) + 1, 0) FROM approval_processes
                    WHERE organization_id = ${ctx.orgId} AND kind = ${kind}),
                  ${ctx.userId}, ${ctx.userId})
                RETURNING *`,
          ),
        )[0];
        if (!row) throw new Error("Process insert returned no row");
        return mapProcess(row);
      });
    } catch (error) {
      if (pgCode(error) === "23505") throw nameConflict();
      throw error;
    }
  }

  async update(
    ctx: OrgContext,
    kind: ProcessKind,
    id: string,
    rawInput: UpdateProcessInput,
  ): Promise<ApprovalProcess> {
    if (!isUuid(id)) throw new NotFoundError();
    const input = parseInput(updateProcessSchema, rawInput);
    try {
      return await withOrg(ctx, async (tx) => {
        await requireProcessAdmin(tx, ctx);
        const current = await this.load(tx, ctx, kind, id);
        const next = {
          name: input.name ?? current.name,
          module: input.module ?? current.module,
          trigger: input.trigger ?? current.trigger,
          criteria: input.criteria ?? current.criteria,
          steps: input.steps ?? current.steps,
          reviewFields: input.reviewFields ?? current.reviewFields,
          onApprove: input.onApprove ?? current.onApprove,
          onReject: input.onReject ?? current.onReject,
          active: input.active ?? current.active,
        };
        this.shape(kind, next);
        await this.assertReviewable(ctx, kind, next.module);
        const definitionChanged =
          input.module || input.criteria || input.reviewFields || input.onApprove || input.onReject;
        if (definitionChanged || (next.active && !current.active))
          await this.assertDefinition(ctx, next);
        if (input.steps || (next.active && !current.active))
          await this.assertApproverRefs(tx, ctx.orgId, next.steps);
        const row = rowsOf(
          await tx.execute(
            sql`UPDATE approval_processes SET name = ${next.name}, module = ${next.module},
                  trigger = ${next.trigger}, criteria = ${JSON.stringify(next.criteria)}::jsonb,
                  steps = ${JSON.stringify(next.steps)}::jsonb,
                  review_fields = ${JSON.stringify(next.reviewFields)}::jsonb,
                  on_approve = ${JSON.stringify(next.onApprove)}::jsonb,
                  on_reject = ${JSON.stringify(next.onReject)}::jsonb,
                  active = ${next.active}, updated_by = ${ctx.userId}, updated_at = now()
                WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`,
          ),
        )[0];
        if (!row) throw new NotFoundError();
        return mapProcess(row);
      });
    } catch (error) {
      if (pgCode(error) === "23505") throw nameConflict();
      throw error;
    }
  }

  /**
   * Deletes a process. One that already decided requests is archived instead, so My Jobs and the
   * history keep its name; one with open requests stays until they are decided or recalled.
   */
  async remove(ctx: OrgContext, kind: ProcessKind, id: string): Promise<null> {
    if (!isUuid(id)) throw new NotFoundError();
    await withOrg(ctx, async (tx) => {
      await requireProcessAdmin(tx, ctx);
      await this.load(tx, ctx, kind, id);
      const archived = await tx.execute(
        sql`UPDATE approval_processes SET deleted_at = now(), active = false, updated_at = now(),
              updated_by = ${ctx.userId}
            WHERE organization_id = ${ctx.orgId} AND kind = ${kind} AND id = ${id}
              AND deleted_at IS NULL RETURNING id`,
      );
      if (archived.rows.length === 0) throw new NotFoundError();
      const open = await tx.execute(
        sql`SELECT 1 FROM approval_requests WHERE organization_id = ${ctx.orgId}
              AND process_id = ${id} AND status IN ${OPEN_SQL} LIMIT 1`,
      );
      if (open.rows.length > 0)
        throw new ConflictError(
          "This process has open requests. Decide or recall them first, or deactivate the process.",
        );
    });
    return null;
  }

  /** Puts the listed processes first, in the given order; unlisted ones keep their relative order after them. */
  async reorder(
    ctx: OrgContext,
    kind: ProcessKind,
    ids: readonly string[],
  ): Promise<ApprovalProcess[]> {
    if (new Set(ids).size !== ids.length || ids.some((id) => !isUuid(id)))
      throw new ValidationError({ ids: ["Send each process id once."] });
    return withOrg(ctx, async (tx) => {
      await requireProcessAdmin(tx, ctx);
      const existing = rowsOf(
        await tx.execute(
          sql`SELECT id FROM approval_processes WHERE organization_id = ${ctx.orgId} AND kind = ${kind}
              AND deleted_at IS NULL ORDER BY position, created_at, id FOR UPDATE`,
        ),
      ).map((row) => String(row.id));
      if (ids.some((id) => !existing.includes(id)))
        throw new ValidationError({ ids: ["Some processes were not found."] });
      for (const id of ids) await this.load(tx, ctx, kind, id);
      const ordered = [...ids, ...existing.filter((id) => !ids.includes(id))];
      for (const [position, id] of ordered.entries()) {
        await tx.execute(
          sql`UPDATE approval_processes SET position = ${position}, updated_at = now(), updated_by = ${ctx.userId}
              WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
        );
      }
      const result = await tx.execute(
        sql`SELECT * FROM approval_processes WHERE organization_id = ${ctx.orgId} AND kind = ${kind}
              AND deleted_at IS NULL ORDER BY position, created_at, id`,
      );
      return openSetups(ctx, rowsOf(result).map(mapProcess));
    });
  }
}
