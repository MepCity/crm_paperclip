import { JobExecutionError } from "@crm/core/jobs";
import { describe, expect, it, vi } from "vitest";

const answer = vi.hoisted(() => ({ code: "unavailable" }));
vi.mock("@/lib/definitions/ports", () => ({
  definitionPorts: async () => ({
    reports: { get: async () => ({ ok: false, error: { code: answer.code } }) },
  }),
}));

const { isReportOpen } = await import("./schedules");
const ctx = { orgId: "o", userId: "u", role: "admin" } as never;

describe("isReportOpen", () => {
  it("lets the run wait while the definition store has no database", async () => {
    answer.code = "unavailable";
    const failure = await isReportOpen(ctx, "r").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(JobExecutionError);
    expect((failure as JobExecutionError).failure).toEqual({
      code: "database_unavailable",
      retryable: true,
    });
    answer.code = "not_found";
    expect(await isReportOpen(ctx, "r")).toBe(false);
  });
});
