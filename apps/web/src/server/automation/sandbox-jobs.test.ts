import type { JobHandler } from "@crm/core/jobs";
import { beforeEach, expect, it, vi } from "vitest";

const inSandbox = vi.hoisted(() => vi.fn<(orgId: string) => Promise<boolean>>());
vi.mock("@crm/core", async (original) => ({ ...(await original<object>()), isSandbox: inSandbox }));

import { jobHandlers, quietInSandbox } from "./runtime";

const handler = (kind: string) =>
  ({ kind, version: 1, run: vi.fn(), isCurrent: vi.fn(async () => true) }) as unknown as JobHandler;
const context = { job: { organizationId: "org" } } as Parameters<JobHandler["isCurrent"]>[0];
beforeEach(() => inSandbox.mockReset());

it("ends work that runs by the clock without a run in a sandbox", async () => {
  const quiet = quietInSandbox(handler("report_schedule"));
  inSandbox.mockResolvedValue(true);
  expect(await quiet.isCurrent(context)).toBe(false);
  inSandbox.mockResolvedValue(false);
  expect(await quiet.isCurrent(context)).toBe(true);
});

it("lets only these kinds of work run in a sandbox", async () => {
  inSandbox.mockResolvedValue(true);
  const running = jobHandlers().filter((one) => !one.isCurrent.toString().includes("isSandbox"));
  // Another kind joins this list only if it answers what somebody did in the sandbox itself.
  expect(running.map(({ kind }) => kind).sort()).toEqual([
    "activity_series",
    "automation_run",
    "circuit_run",
    "document_merge",
    "function_run",
    "macro_run",
  ]);
});
