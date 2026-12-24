import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AuditAction } from "../audit-log/model";
import { ConflictError, errorText, ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  isReadyReason,
  MAX_KEPT_REASONS,
  MAX_REASON_NAME,
  MAX_REASONS,
  type NamedReason,
  REJECT_REASONS,
  type RejectReason,
  type RejectReasonList,
  reasonKey,
} from "./reasons";
import { requireProcessAdmin, rowsOf } from "./shared";

const START: RejectReasonList = {
  revision: 0,
  reasons: REJECT_REASONS.map((id) => ({ id, name: null, active: true })),
};

/** The list in its order, closed reasons included. */
export async function loadRejectReasons(tx: Transaction, orgId: string): Promise<RejectReasonList> {
  const [row] = rowsOf(
    await tx.execute(
      sql`SELECT reject_reasons, revision FROM review_settings WHERE organization_id = ${orgId}`,
    ),
  );
  return row
    ? { revision: Number(row.revision), reasons: row.reject_reasons as RejectReason[] }
    : START;
}

export const getRejectReasons = (ctx: OrgContext): Promise<RejectReasonList> =>
  withOrg(ctx, async (tx) => {
    await requireProcessAdmin(tx, ctx);
    return loadRejectReasons(tx, ctx.orgId);
  });

const inputSchema = z.object({
  revision: z.number().int().min(0),
  reasons: z
    .array(
      z.object({
        /** Null: a new one. */
        id: z.string().min(1).max(60).nullable(),
        /** Null keeps the name that comes with a ready reason. */
        name: z.string().trim().max(MAX_REASON_NAME).nullable(),
        active: z.boolean(),
      }),
    )
    .max(MAX_KEPT_REASONS),
});
export type RejectReasonInput = z.infer<typeof inputSchema>;

export interface RejectReasonChange extends NamedReason {
  action: Extract<AuditAction, "created" | "updated" | "activated" | "deactivated" | "reordered">;
}

const refuse = (key: string, text: string, values?: Record<string, number>) =>
  new ValidationError({ reasons: [errorText(key, text, values)] });

/** What is different, one entry for each thing that was done. */
function changesOf(
  before: readonly RejectReason[],
  after: readonly RejectReason[],
): RejectReasonChange[] {
  const changes = after.flatMap(({ id, name, active }): RejectReasonChange[] => {
    const old = before.find((reason) => reason.id === id);
    if (!old) return [{ id, name, action: "created" }];
    return [
      ...(old.name !== name ? [{ id, name, action: "updated" } as const] : []),
      ...(old.active !== active
        ? [{ id, name, action: active ? "activated" : "deactivated" } as const]
        : []),
    ];
  });
  const kept = after.filter(({ id }) => before.some((reason) => reason.id === id));
  const moved = kept.find(({ id }, index) => before[index]?.id !== id);
  return moved ? [...changes, { id: moved.id, name: moved.name, action: "reordered" }] : changes;
}

/** Stores the whole list. A reason is never taken off it, only closed: old decisions name it. */
export function saveRejectReasons(
  ctx: OrgContext,
  raw: RejectReasonInput,
): Promise<RejectReasonList & { changes: RejectReasonChange[] }> {
  return withOrg(ctx, async (tx) => {
    await requireProcessAdmin(tx, ctx);
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success)
      throw refuse("rejectReasonList", "Check the names of the reasons and try again.");
    const input = parsed.data;
    const before = await loadRejectReasons(tx, ctx.orgId);
    const stale = () =>
      new ConflictError(
        errorText("rejectReasonsChanged", "Somebody else changed the reasons. Load them again."),
      );
    if (before.revision !== input.revision) throw stale();
    const reasons = input.reasons.map(({ id, name, active }) => {
      if (id !== null && !before.reasons.some((reason) => reason.id === id)) throw stale();
      if (!name && (id === null || !isReadyReason(id)))
        throw refuse("rejectReasonName", "Give every reason a name.");
      return { id: id ?? randomUUID(), name: name || null, active };
    });
    const ids = new Set(reasons.map(({ id }) => id));
    if (ids.size !== reasons.length || before.reasons.some(({ id }) => !ids.has(id)))
      throw refuse("rejectReasonKept", "A reason can be closed, but not removed.");
    const names = reasons.flatMap(({ name }) => (name ? [reasonKey(name)] : []));
    if (new Set(names).size !== names.length)
      throw refuse("rejectReasonTwice", "Two reasons have the same name.");
    if (reasons.filter(({ active }) => active).length > MAX_REASONS)
      throw refuse("rejectReasonMax", "At most {max} reasons can be open.", { max: MAX_REASONS });
    const changes = changesOf(before.reasons, reasons);
    if (!changes.length) return { ...before, changes };
    const stored = await tx.execute(sql`
      INSERT INTO review_settings (organization_id, reject_reasons)
      VALUES (${ctx.orgId}, ${JSON.stringify(reasons)}::jsonb)
      ON CONFLICT (organization_id) DO UPDATE
        SET reject_reasons = excluded.reject_reasons, revision = review_settings.revision + 1
        WHERE review_settings.revision = ${input.revision}
      RETURNING revision`);
    const [row] = rowsOf(stored);
    if (!row) throw stale();
    return { revision: Number(row.revision), reasons, changes };
  });
}

/** The chosen reasons as a decision keeps them: with the names they have now. */
export async function chosenReasons(
  tx: Transaction,
  orgId: string,
  ids: readonly string[],
): Promise<NamedReason[]> {
  if (!ids.length) return [];
  const { reasons } = await loadRejectReasons(tx, orgId);
  return [...new Set(ids)].map((id) => {
    const reason = reasons.find((one) => one.id === id && one.active);
    if (!reason)
      throw refuse("rejectReasonClosed", "One of the reasons is closed. Open the record again.");
    return { id, name: reason.name };
  });
}
