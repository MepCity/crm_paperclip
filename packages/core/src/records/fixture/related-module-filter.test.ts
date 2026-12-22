import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "../../errors";
import type { RecordService, RelatedModuleFilter } from "../contract";
import {
  casesRecordServiceContractModule,
  eventsRecordServiceContractModule,
} from "../contract-suite-module";
import { createFixtureRecordService } from "./index";

describe("related-module list filter (Cases)", () => {
  let service: RecordService;
  let viewId: string;
  let withCall: string;
  let bare: string;
  const subjectFilter = {
    field: "Subject",
    comparator: "starts_with" as const,
    value: "RMF ",
  };
  const ids = async (relatedModules: readonly RelatedModuleFilter[], filters = subjectFilter) =>
    (
      await service.list("Cases", { viewId, page: 1, perPage: 100, filters, relatedModules })
    ).records
      .map((r) => r.id)
      .sort();
  beforeEach(async () => {
    service = createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "related-filter",
      orgName: "Synthetic",
      userId: "user",
      role: "admin",
    });
    viewId = (await service.listViews("Cases")).find((v) => v.isDefault)?.id ?? "";
    const base = casesRecordServiceContractModule.buildMinimalValidInput();
    withCall = (await service.create("Cases", { ...base, Subject: "RMF with" })).id;
    bare = (await service.create("Cases", { ...base, Subject: "RMF bare" })).id;
    await service.create("Calls", {
      Call_Type: "Outbound",
      Call_Start_Time: "2026-01-15T10:00:00.000Z",
      Call_Duration: "05:00",
      Subject: "Ping",
      What_Id: { module: "Cases", id: withCall },
    });
    await service.create("Notes", {
      Parent_Id: { module: "Cases", id: bare },
      Note_Content: "hello",
    });
  });
  it("with / without presence", async () => {
    expect(await ids([{ module: "Calls", presence: "with", criteria: [] }])).toEqual([withCall]);
    expect(await ids([{ module: "Calls", presence: "without", criteria: [] }])).toEqual([bare]);
    expect(await ids([{ module: "Notes", presence: "with", criteria: [] }])).toEqual([bare]);
    expect(await ids([{ module: "Tasks", presence: "with", criteria: [] }])).toEqual([]);
  });
  it("applies child criteria and combines rows with AND", async () => {
    const hit = { field: "Subject", comparator: "equal" as const, value: "Ping" };
    const miss = { field: "Subject", comparator: "equal" as const, value: "Nope" };
    expect(await ids([{ module: "Calls", presence: "with", criteria: [hit] }])).toEqual([withCall]);
    expect(await ids([{ module: "Calls", presence: "with", criteria: [miss] }])).toEqual([]);
    expect(await ids([{ module: "Calls", presence: "without", criteria: [miss] }])).toEqual(
      [bare, withCall].sort(),
    );
    expect(
      await ids([
        { module: "Calls", presence: "with", criteria: [] },
        { module: "Notes", presence: "without", criteria: [] },
      ]),
    ).toEqual([withCall]);
  });
  it("rejects over-limit and unsupported requests", async () => {
    const row = { module: "Calls" as const, presence: "with" as const, criteria: [] };
    await expect(ids([row, row, row, row])).rejects.toBeInstanceOf(ValidationError);
    const c = { field: "Subject", comparator: "equal" as const, value: "x" };
    await expect(ids([{ ...row, criteria: [c, c, c, c, c, c] }])).rejects.toBeInstanceOf(
      ValidationError,
    );
    // Solutions offers Notes alone, although a call can name a solution.
    const view = (await service.listViews("Solutions")).find((v) => v.isDefault)?.id ?? "";
    await expect(
      service.list("Solutions", { viewId: view, page: 1, perPage: 10, relatedModules: [row] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
  it("filters the other parents too, a campaign through the activity's related record", async () => {
    const view = (await service.listViews("Campaigns")).find((v) => v.isDefault)?.id ?? "";
    const list = { viewId: view, page: 1, perPage: 100 };
    const campaign = (await service.list("Campaigns", list)).records[0]?.id ?? "";
    await service.create("Tasks", {
      Subject: "Plan",
      What_Id: { module: "Campaigns", id: campaign },
    });
    const row = { module: "Tasks" as const, criteria: [] };
    const found = async (presence: "with" | "without") =>
      (
        await service.list("Campaigns", { ...list, relatedModules: [{ ...row, presence }] })
      ).records.map((record) => record.id);
    expect(await found("with")).toEqual([campaign]);
    expect(await found("without")).not.toContain(campaign);
  });
  it("covers Meetings and Tasks with presence and criteria", async () => {
    const meeting = eventsRecordServiceContractModule.buildMinimalValidInput({
      Event_Title: "Sync",
      What_Id: { module: "Cases", id: withCall },
    });
    await service.create("Events", meeting);
    await service.create("Tasks", {
      Subject: "Todo",
      What_Id: { module: "Cases", id: bare },
    });
    const hit = { field: "Subject", comparator: "equal" as const, value: "Todo" };
    const miss = { field: "Subject", comparator: "equal" as const, value: "Nope" };
    expect(await ids([{ module: "Meetings", presence: "with", criteria: [] }])).toEqual([withCall]);
    expect(await ids([{ module: "Meetings", presence: "without", criteria: [] }])).toEqual([bare]);
    expect(await ids([{ module: "Tasks", presence: "with", criteria: [hit] }])).toEqual([bare]);
    expect(await ids([{ module: "Tasks", presence: "without", criteria: [hit] }])).toEqual([
      withCall,
    ]);
    expect(await ids([{ module: "Tasks", presence: "with", criteria: [miss] }])).toEqual([]);
  });
  it("requires all criteria to match the same child", async () => {
    await service.create("Calls", {
      Call_Type: "Inbound",
      Call_Start_Time: "2026-01-16T10:00:00.000Z",
      Call_Duration: "05:00",
      Subject: "Other",
      What_Id: { module: "Cases", id: withCall },
    });
    const a = { field: "Subject", comparator: "equal" as const, value: "Ping" };
    const b = { field: "Call_Type", comparator: "equal" as const, value: "Inbound" };
    expect(await ids([{ module: "Calls", presence: "with", criteria: [a, b] }])).toEqual([]);
    expect(await ids([{ module: "Calls", presence: "with", criteria: [a] }])).toEqual([withCall]);
  });
  it("enforces parent and child visibility", async () => {
    const blocked = new Set<string>();
    const svc = createFixtureRecordService(
      { orgId: randomUUID(), orgSlug: "rmf-vis", orgName: "S", userId: "user", role: "admin" },
      { canReadRecord: (_m, id) => !blocked.has(id) },
    );
    const base = casesRecordServiceContractModule.buildMinimalValidInput();
    const a = (await svc.create("Cases", { ...base, Subject: "RMF a" })).id;
    const b = (await svc.create("Cases", { ...base, Subject: "RMF b" })).id;
    const call = (
      await svc.create("Calls", {
        Call_Type: "Outbound",
        Call_Start_Time: "2026-01-15T10:00:00.000Z",
        Call_Duration: "05:00",
        Subject: "Ping",
        What_Id: { module: "Cases", id: a },
      })
    ).id;
    const view = (await svc.listViews("Cases")).find((v) => v.isDefault)?.id ?? "";
    const run = async (presence: "with" | "without") =>
      (
        await svc.list("Cases", {
          viewId: view,
          page: 1,
          perPage: 100,
          filters: subjectFilter,
          relatedModules: [{ module: "Calls", presence, criteria: [] }],
        })
      ).records.map((r) => r.id);
    expect(await run("with")).toEqual([a]);
    blocked.add(call); // hidden child no longer counts
    expect(await run("with")).toEqual([]);
    expect((await run("without")).sort()).toEqual([a, b].sort());
    blocked.add(a); // hidden parent never appears
    expect(await run("without")).toEqual([b]);
    blocked.delete(call);
    expect(await run("with")).toEqual([]);
  });
});
