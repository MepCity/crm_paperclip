import type { OrgContext } from "@crm/core";
import { throughChannel } from "@crm/core/access";
import {
  checkQuery,
  type QueryParams,
  type QueryResult,
  queryForCode,
  queryRecords,
  runQuery,
} from "@crm/core/queries";
import { DEFAULT_TIME_ZONE } from "@/lib/locale";
import { getRecordService } from "@/lib/records";

const zoneOf = (ctx: OrgContext) => ctx.timeZone ?? DEFAULT_TIME_ZONE;

/**
 * A query for the person of `ctx`; the record service decides which rows and fields are theirs.
 * Its answer goes to somebody's code, so it lacks what other programs may not get.
 */
export const answerQuery = (
  ctx: OrgContext,
  text: string,
  params: QueryParams,
): Promise<QueryResult> =>
  throughChannel("external", () =>
    runQuery(getRecordService(ctx), text, { params, timeZone: zoneOf(ctx) }),
  );

export const validateQuery = (ctx: OrgContext, text: string): Promise<void> =>
  checkQuery(getRecordService(ctx), text, zoneOf(ctx));

/** `crm.query`: a stored query by its API name, answered for whoever the function runs for. */
export async function queryFromCode(ctx: OrgContext, name: string, params: QueryParams) {
  const result = await answerQuery(ctx, await queryForCode(ctx, name), params);
  return { records: queryRecords(result), more: result.more };
}
