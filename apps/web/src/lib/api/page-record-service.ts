import type { OrgContext } from "@crm/core";
import { createHttpRecordService } from "./client/http-record-service";
import { operationDeps, runOperation } from "./operation-route";
import { operationPermission } from "./route-permissions";
import { assertApiPermission } from "./server";
import { type Operation, type OperationDeps, operations } from "./wire/operations";

// This transport is private to server-rendered pages. Only their read operations are bound.
const pageReads = [
  operations.module,
  operations.fields,
  operations.layouts,
  operations.views,
  operations.view,
  operations.users,
  operations.count,
  operations.bulk,
  operations.record,
].map((operation) => ({
  operation,
  pattern: new RegExp(
    `^${operation.path.replace(/\./g, "\\.").replace(/\{(\w+)\}/g, "(?<$1>[^/]+)")}$`,
  ),
}));

export function assertPageRead(
  ctx: OrgContext,
  operation: Operation,
  params: Record<string, string>,
  query?: Record<string, string>,
) {
  return assertApiPermission(ctx, operationPermission(operation.method, operation.path), {
    method: operation.method,
    params,
    ...(query ? { query } : {}),
  });
}

function pageOperationDeps(ctx: OrgContext): OperationDeps {
  const deps = operationDeps(ctx);
  const { records, members, formerMembers } = deps;
  const projections = new Map<string, ReturnType<typeof records.getModuleProjection>>();
  let current: ReturnType<typeof members> | undefined;
  let former: ReturnType<typeof members> | undefined;
  return {
    ...deps,
    members: () => (current ??= members()),
    ...(formerMembers ? { formerMembers: () => (former ??= formerMembers()) } : {}),
    records: {
      ...records,
      getModuleProjection(module) {
        // Module, fields, layout and views all use the same effective schema in this response.
        const known = projections.get(module);
        if (known) return known;
        const read = records.getModuleProjection(module);
        projections.set(module, read);
        return read;
      },
    },
  };
}

/** Use the screen's codecs and the API's authorization and services without an HTTP round trip. */
export function createPageRecordService(ctx: OrgContext) {
  let deps: OperationDeps | undefined;
  return createHttpRecordService({
    orgSlug: ctx.orgSlug,
    async fetch(path, options) {
      const url = new URL(path, "http://page.local");
      const method = options?.method ?? "GET";
      for (const { operation, pattern } of pageReads) {
        if (method !== operation.method) continue;
        const match = pattern.exec(url.pathname);
        if (!match) continue;
        const params = Object.fromEntries(
          Object.entries(match.groups ?? {}).map(([key, value]) => [
            key,
            decodeURIComponent(value),
          ]),
        );
        const query = Object.fromEntries(url.searchParams);
        await assertPageRead(ctx, operation, params, query);
        const { body } = await runOperation(operation, () => (deps ??= pageOperationDeps(ctx)), {
          params,
          query,
          body: options?.body,
        });
        // Match the HTTP JSON codec before anything is stored in the hydration payload.
        return JSON.parse(JSON.stringify(body));
      }
      throw new Error("Unsupported page read");
    },
  });
}
