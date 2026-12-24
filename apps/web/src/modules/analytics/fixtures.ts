import { randomUUID } from "node:crypto";
import type { DashboardComponent } from "@crm/core/dashboards";
import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import type { ReportSource } from "@/modules/reports/record-port";
import { type ComputeOptions, computeComponent } from "./compute";
import type { ReadyResult } from "./port";

export const NOW = "2026-03-15T12:00:00Z";
export const base: DashboardComponent = {
  id: "c",
  type: "column",
  title: "Test",
  reportId: null,
  module: "Deals",
  criteria: null,
  measure: { function: "count" },
  dateField: "Created_Time",
  grouping: null,
  order: "group",
  limit: null,
  period: null,
  compare: false,
  target: null,
  rows: [],
  width: 6,
  height: 3,
};
export const sumOfAmount = { function: "sum", field: "Amount" } as const;
export const byStage = { field: "Stage", direction: "asc" } as const;

/** A fixture organization whose records are only those of one test. */
export function setup() {
  const readable = new Set<string>();
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "dashboards-test",
    orgName: "Dashboards test",
    userId: "rep-one",
    role: "admin" as const,
  };
  let clock = NOW;
  const writer = createFixtureRecordService(ctx, {
    system: true,
    now: () => new Date(clock),
    listMemberIds: async () => ["rep-one", "rep-two"],
  });
  // Only the records of one test: the fixture service also holds sample records.
  const service: ReportSource = createFixtureRecordService(ctx, {
    system: true,
    canReadRecord: (_module, id) => readable.has(id),
  });
  const options: ComputeOptions = {
    now: new Date(NOW),
    timeZone: "Europe/Istanbul",
    ownerNames: new Map([
      ["rep-one", "Zeynep"],
      ["rep-two", "Ali"],
    ]),
    period: null,
    canViewModule: () => true,
    report: async () => null,
  };
  const lead = async (createdAt: string, input: RecordInput = {}) => {
    clock = createdAt;
    const record = await writer.create("Leads", { Last_Name: "L", Company: "C", ...input });
    readable.add(record.id);
    clock = NOW;
    return record.id;
  };
  const deal = async (name: string, input: RecordInput, createdAt = NOW) => {
    clock = createdAt;
    const account = await writer.create("Accounts", { Account_Name: "Account" });
    const record = await writer.create("Deals", {
      Account_Name: { module: "Accounts", id: account.id },
      Deal_Name: name,
      Stage: "Qualification",
      Closing_Date: "2026-03-01",
      ...input,
    });
    readable.add(record.id);
    clock = NOW;
    return record.id;
  };
  /** Changes a record at a given moment. */
  const edit = async (module: string, id: string, at: string, input: RecordInput) => {
    clock = at;
    await writer.update(module, id, input);
    clock = NOW;
  };
  const run = (
    patch: Partial<DashboardComponent>,
    extra: Partial<ComputeOptions> = {},
    source = service,
  ) => computeComponent(source, { ...base, ...patch }, { ...options, ...extra });
  const ready = async (...args: Parameters<typeof run>): Promise<ReadyResult> => {
    const result = await run(...args);
    if (result.state !== "ready") throw new Error(JSON.stringify(result));
    return result;
  };
  /** Lets the reader see a record made here, or no longer. */
  const show = (id: string) => void readable.add(id);
  const hide = (id: string) => void readable.delete(id);
  return { ctx, show, hide, writer, service, options, lead, deal, edit, run, ready };
}
/** The same service as a person sees it whose profile hides one field. */
export function without(service: ReportSource, hidden: string): ReportSource {
  return {
    getHomeCurrency: () => service.getHomeCurrency(),
    readAll: (module, query) => service.readAll(module, query),
    getModule: async (module) => {
      const metadata = await service.getModule(module);
      return { ...metadata, fields: metadata.fields.filter((f) => f.apiName !== hidden) };
    },
  };
}
export const outline = (result: ReadyResult) =>
  result.points.map((point) => [point.key, point.count, point.amount]);
