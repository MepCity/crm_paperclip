import { getAccessSnapshot } from "@crm/core/access";
import { ForbiddenError, NotFoundError } from "@crm/core/errors";
import type { OrgContext } from "@crm/core/records";
import { assertRecordEditable } from "@crm/core/records/record-guard";
import { RESTRICTED_ID } from "@crm/core/records/restricted";
import { restrictedName } from "@crm/core/records/restricted-name";
import { getRecordService } from "@/lib/records";

/**
 * The record-level guard for every route that reaches data through a record id. The module
 * permission of `apiRoute` is not enough: a route must also prove that the caller can open this
 * record. A missing and a forbidden record look the same (404).
 *
 * A route that is addressed by the id of a row belonging to a record (an enrollment, a journey
 * instance) passes `notFound`, the message of its own "missing row" answer.
 */
export async function requireRecordRead(
  ctx: OrgContext,
  module: string,
  recordId: string,
  notFound?: string,
): Promise<void> {
  try {
    await getRecordService(ctx).get(module, recordId);
  } catch (error) {
    if (notFound && error instanceof NotFoundError) throw new NotFoundError(notFound);
    throw error;
  }
}

/** 404 when the record cannot be opened, 403 when it can be read but not edited. */
export async function requireRecordEdit(
  ctx: OrgContext,
  module: string,
  recordId: string,
): Promise<void> {
  await assertRecordEditable(
    { accessSnapshot: await getAccessSnapshot(ctx), recordService: getRecordService(ctx) },
    module,
    recordId,
  );
}

/** Drops list rows that point at records the caller cannot open. */
export async function readableRecordRows<T extends { recordModule: string; recordId: string }>(
  ctx: OrgContext,
  rows: readonly T[],
): Promise<T[]> {
  const records = getRecordService(ctx);
  const readable = await Promise.all(
    rows.map(async (row) => {
      try {
        await records.get(row.recordModule, row.recordId);
        return true;
      } catch (error) {
        if (error instanceof NotFoundError) return false;
        throw error;
      }
    }),
  );
  return rows.filter((_, index) => readable[index]);
}

/**
 * For values read by the system on the caller's behalf (the approver's preview): links to
 * records the caller cannot open read "No access".
 */
export async function maskUnreadableLookups(
  ctx: OrgContext,
  fields: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const entries = await Promise.all(
    Object.entries(fields).map(async ([name, value]) => {
      const ref = value as { module?: unknown; id?: unknown } | null;
      if (!ref || typeof ref.module !== "string" || typeof ref.id !== "string")
        return [name, value] as const;
      try {
        await getRecordService(ctx).get(ref.module, ref.id);
        return [name, value] as const;
      } catch (error) {
        if (!(error instanceof NotFoundError) && !(error instanceof ForbiddenError)) throw error;
        const hidden = { module: ref.module, id: RESTRICTED_ID, name: await restrictedName(ctx) };
        return [name, hidden] as const;
      }
    }),
  );
  return Object.fromEntries(entries);
}

/** An approval detail as the caller may see it. */
export async function maskApprovalDetail<
  T extends { record: { fields: Record<string, unknown> } | null },
>(ctx: OrgContext, detail: T): Promise<T> {
  if (!detail.record) return detail;
  const fields = await maskUnreadableLookups(ctx, detail.record.fields);
  return { ...detail, record: { ...detail.record, fields } };
}
