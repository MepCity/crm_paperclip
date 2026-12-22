import { getAccessSnapshot } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import type { OrgContext } from "@crm/core/records";
import { assertRecordEditable } from "@crm/core/records/record-guard";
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
