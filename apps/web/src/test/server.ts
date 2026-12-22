import type { OrgContext } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { vi } from "vitest";
import { encodeError } from "@/lib/api/wire/errors";
import { type OperationDeps, operations } from "@/lib/api/wire/operations";

export type ServerCall = { method: string; path: string; query: URLSearchParams; body: unknown };
export type ServerHandler = (call: ServerCall) => unknown;

/**
 * Replaces only the network. Record and metadata requests run the application's real wire
 * operations against the fixture service; `routes` answers the rest by "METHOD /path". A screen
 * under test therefore keeps its own hooks and providers, and a missing one fails the test.
 */
export function stubServer(routes: Record<string, ServerHandler> = {}) {
  const context: OrgContext = {
    orgId: `test-${crypto.randomUUID()}`,
    orgSlug: "test-org",
    orgName: "Test Org",
    userId: "user-1",
    role: "admin",
  };
  const records = createFixtureRecordService(context, { system: true });
  const deps = { records } as unknown as OperationDeps;
  const calls: ServerCall[] = [];
  const answer = async (call: ServerCall) => {
    const route = routes[`${call.method} ${call.path}`];
    if (route) return route(call);
    for (const operation of Object.values(operations)) {
      const keys = [...operation.path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1] ?? "");
      const match = new RegExp(`^${operation.path.replace(/\{[^}]+\}/g, "([^/]+)")}$`).exec(
        call.path,
      );
      if (operation.method !== call.method || !match) continue;
      const result = await operation.run(deps, {
        params: Object.fromEntries(
          keys.map((key, index) => [key, decodeURIComponent(match[index + 1] ?? "")]),
        ),
        query: Object.fromEntries(call.query),
        body: call.body,
      });
      return result.body;
    }
    throw new Error(`Unexpected request: ${call.method} ${call.path}`);
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const call: ServerCall = {
      method: init?.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    try {
      const body = await answer(call);
      if (body instanceof Response) return body;
      return body === undefined || body === null
        ? new Response(null, { status: 204 })
        : Response.json(body);
    } catch (error) {
      const { status, body } = encodeError(error);
      return Response.json(body, { status });
    }
  });
  return { calls, context, records };
}
