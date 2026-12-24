import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { RecordData } from "../records/contract";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import { getRejectReasons, type RejectReasonInput, saveRejectReasons } from "./reject-reasons";
import { ApprovalService } from "./service";
import type { DecisionInput } from "./types";
import { reviewRounds, reviewUsage } from "./usage";

/** The analysis of reviews, against what PostgreSQL works out from the same decisions. */
describe("the analysis of reviews", () => {
  let pool: Pool;
  let admin: OrgContext;
  let first: OrgContext;
  let second: OrgContext;
  const records = new Map<string, RecordData>();
  const service = new ApprovalService({
    systemRecords: () => ({
      get: async (_module, id) => {
        const record = records.get(id);
        if (!record) throw new NotFoundError();
        return record;
      },
      update: async () => {
        throw new NotFoundError();
      },
    }),
  });
  const save = (id: string, kind: "create" | "edit", module = "Deals") => {
    const record = { id, fields: { Deal_Name: id, Amount: 1, Owner: admin.userId } };
    records.set(id, record as RecordData);
    return service.afterWrite(admin, { module, kind, record, previous: undefined, label: id });
  };
  const requestOf = async (id: string) =>
    String(
      (
        await pool.query(
          `SELECT id FROM approval_requests WHERE organization_id = $1 AND record_id = $2
            ORDER BY submitted_at DESC LIMIT 1`,
          [admin.orgId, id],
        )
      ).rows[0]?.id,
    );
  const decide = async (
    ctx: OrgContext,
    id: string,
    action: "approve" | "reject" | "recall",
    more: DecisionInput = {},
  ) =>
    service.decide(ctx, await requestOf(id), action, {
      ...(action === "reject" ? { comment: "Look again" } : {}),
      ...more,
    });
  const publish = async (name: string, module: string, rule: "any" | "all") => {
    const { id } = await service.processes.create(admin, "review", {
      ...{ name, module, trigger: "create_or_edit", reviewFields: ["Deal_Name", "Amount"] },
      steps: [
        { name: "S", rule, approvers: { kind: "users", refs: [first.userId, second.userId] } },
      ],
      ...(module === "Deals" ? {} : { reviewFields: ["Last_Name"] }),
    });
    await service.processes.update(admin, "review", id, { active: true });
    return id;
  };
  const ids: string[] = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    admin = (await createTestOrganization()).ctx;
    first = (await addTestMember(admin, "member")).ctx;
    second = (await addTestMember(admin, "member")).ctx;
    ids.push(await publish("Deal check", "Deals", "all"));
    ids.push(await publish("Lead check", "Leads", "any"));

    for (const id of ["done", "twice", "partly", "rejected", "back", "waits", "recalled", "old"])
      await save(id, "create");
    await decide(first, "done", "approve");
    await decide(second, "done", "approve");
    await decide(first, "twice", "reject", {
      rejectedFields: ["Amount"],
      reasons: ["invalid_entry", "data_mismatch"],
    });
    await save("twice", "edit");
    await decide(first, "twice", "reject", {
      rejectedFields: ["Amount", "Deal_Name"],
      reasons: ["invalid_entry"],
    });
    await save("twice", "edit");
    await decide(first, "twice", "approve");
    await decide(second, "twice", "approve");
    await decide(first, "partly", "approve");
    await decide(first, "rejected", "reject", { reasons: ["invalid_entry"] });
    await decide(first, "back", "reject");
    await save("back", "edit");
    await decide(admin, "recalled", "recall");
    await decide(first, "old", "reject");
    await save("lead", "create", "Leads");
    await decide(second, "lead", "approve");
    // The decision about "old" is from before fields and reasons were recorded.
    await pool.query(
      `UPDATE approval_actions a SET review_fields = NULL, reject_reasons = NULL
        FROM approval_requests r WHERE r.id = a.request_id AND r.organization_id = $1
          AND r.record_id = 'old'`,
      [admin.orgId],
    );
    // Moves everything into the past, each step an hour and a quarter after the one before it.
    await pool.query(
      `UPDATE approval_actions a SET acted_at = timestamptz '2026-12-01 00:00Z' + n * interval '75 minutes'
        FROM (SELECT id, row_number() OVER (PARTITION BY request_id ORDER BY acted_at, id) AS n
          FROM approval_actions WHERE organization_id = $1) s
        WHERE a.organization_id = $1 AND a.id = s.id`,
      [admin.orgId],
    );
  });
  afterAll(() => pool?.end());

  const now = new Date("2026-12-10T00:00:00Z");
  const usage = (filter = {}) => reviewUsage(admin, filter, now);

  it("says where every record is in its review", async () => {
    expect((await usage()).states).toEqual({
      ...{ waiting: 1, in_progress: 1, rejected: 2, waiting_again: 1, reviewed: 3, closed: 1 },
    });
    expect((await usage({ processId: ids[1] })).states).toMatchObject({ waiting: 0, reviewed: 1 });
    expect((await usage({ module: "Leads" })).states).toMatchObject({ rejected: 0, reviewed: 1 });
    expect((await usage({ processId: "nonsense" })).waits).toEqual([]);
  });

  it("counts fields and reasons by record, and names what was not recorded", async () => {
    const found = await usage();
    const { rows } = await pool.query(
      `SELECT f->>'field' AS field, count(DISTINCT r.record_id) AS n
        FROM approval_actions a JOIN approval_requests r ON r.id = a.request_id,
          jsonb_array_elements(a.review_fields) f
        WHERE a.organization_id = $1 AND a.action = 'rejected' GROUP BY 1 ORDER BY 1`,
      [admin.orgId],
    );
    expect(rows).toEqual([
      { field: "Amount", n: "1" },
      { field: "Deal_Name", n: "1" },
    ]);
    expect(found.fields).toEqual([
      // Rejected twice and approved in the end: one record in both columns.
      { module: "Deals", field: "Amount", approved: 3, rejected: 1 },
      { module: "Deals", field: "Deal_Name", approved: 3, rejected: 1 },
      { module: "Leads", field: "Last_Name", approved: 1, rejected: 0 },
    ]);
    expect(found.decisionsWithoutFields).toBe(1);
    expect(found.reasons).toEqual([
      { reason: "invalid_entry", name: null, earlier: [], active: true, records: 2 },
      { reason: null, name: null, earlier: [], active: false, records: 2 },
      { reason: "data_mismatch", name: null, earlier: [], active: true, records: 1 },
    ]);
  });

  it("measures every round from handing in to the decision", async () => {
    // A round of its own query: the last decision before the next hand-in ends it.
    const { rows } = await pool.query(
      `WITH s AS (
          SELECT r.process_id, r.id, r.status, a.action, a.acted_at,
            count(*) FILTER (WHERE a.action = 'submitted')
              OVER (PARTITION BY r.id ORDER BY a.acted_at) AS round
          FROM approval_actions a JOIN approval_requests r ON r.id = a.request_id
          WHERE a.organization_id = $1
        ), rounds AS (
          SELECT process_id, id, round, status, min(acted_at) AS start,
            max(acted_at) FILTER (WHERE action IN ('approved', 'rejected')) AS "end",
            bool_or(action = 'rejected') AS rejected,
            round = max(round) OVER (PARTITION BY id) AS last
          FROM s GROUP BY process_id, id, round, status
        )
        SELECT process_id, count(*) FILTER (WHERE ended) AS rounds,
          avg(extract(epoch FROM "end" - start)) FILTER (WHERE ended) AS average,
          max(extract(epoch FROM "end" - start)) FILTER (WHERE ended) AS longest,
          count(*) FILTER (WHERE waits) AS open,
          max(extract(epoch FROM $2::timestamptz - start)) FILTER (WHERE waits) AS longest_open
        FROM (SELECT *, rejected OR (last AND status = 'approved') AS ended,
          last AND status = 'waiting_review' AS waits FROM rounds) r GROUP BY process_id`,
      [admin.orgId, now.toISOString()],
    );
    const { waits } = await usage();
    expect(waits).toHaveLength(2);
    for (const row of rows)
      expect(waits.find(({ processId }) => processId === row.process_id)).toEqual({
        ...{ processId: row.process_id, rounds: Number(row.rounds) },
        ...{ average: Math.round(Number(row.average)), longest: Number(row.longest) },
        ...{ open: Number(row.open), longestOpen: row.longest_open && Number(row.longest_open) },
      });
    expect(waits.find(({ processId }) => processId === ids[0])).toMatchObject({
      ...{ rounds: 7, open: 3 },
    });
  });

  it("does not count the time in the recycle bin, nor a round nobody decided", () => {
    const hour = 3_600_000;
    const steps = (...list: [Parameters<typeof reviewRounds>[0][number]["action"], number][]) =>
      list.map(([action, at]) => ({ action, at: at * hour }));
    const restored = steps(
      ...(
        [
          ["submitted", 0],
          ["record_deleted", 1],
          ["record_restored", 10],
        ] as const
      ).map(([action, at]): [typeof action, number] => [action, at]),
    );
    expect(reviewRounds(restored, "waiting_review", 12 * hour)).toEqual({
      ...{ ended: [], open: 3 * hour },
    });
    expect(
      reviewRounds([...restored, ...steps(["approved", 11])], "approved", 12 * hour).ended,
    ).toEqual([2 * hour]);
    expect(
      reviewRounds(steps(["submitted", 0], ["approved", 1], ["recalled", 2]), "recalled", 0),
    ).toEqual({ ended: [], open: null });
    expect(
      reviewRounds(steps(["submitted", 0], ["rejected", 1], ["record_deleted", 2]), "recalled", 0)
        .ended,
    ).toEqual([hour]);
  });

  it("keeps the figures of a deleted process, and shows them to its administrators only", async () => {
    await service.processes.remove(admin, "review", ids[1] ?? "");
    expect((await usage()).processes).toEqual([
      { id: ids[0], name: "Deal check", module: "Deals", deleted: false },
      { id: ids[1], name: "Lead check", module: "Leads", deleted: true },
    ]);
    await expect(reviewUsage(first)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("takes only fields of the review, and only with a rejection", async () => {
    const refused = [
      decide(first, "waits", "reject", { rejectedFields: ["Secret"] }),
      decide(first, "waits", "approve", { reasons: ["invalid_entry"] }),
    ];
    for (const attempt of refused) await expect(attempt).rejects.toBeInstanceOf(ValidationError);
    const detail = await decide(first, "waits", "reject", {
      ...{ rejectedFields: ["Amount"], reasons: ["data_insufficient"] },
    });
    expect(detail.actions.at(-1)).toMatchObject({
      ...{
        action: "rejected",
        rejectedFields: ["Amount"],
        reasons: [{ id: "data_insufficient", name: null }],
      },
    });
  });

  it("keeps the names reasons had, whatever the administrator does with them later", async () => {
    const first3 = await getRejectReasons(admin);
    expect(first3.reasons.map(({ id, active }) => [id, active])).toEqual([
      ...[
        ["invalid_entry", true],
        ["data_insufficient", true],
        ["data_mismatch", true],
      ],
    ]);
    const [invalid, insufficient, mismatch] = first3.reasons;
    if (!invalid || !insufficient || !mismatch) throw new Error("The ready reasons are missing.");
    const added = await saveRejectReasons(admin, {
      revision: first3.revision,
      reasons: [...first3.reasons, { id: null, name: " No stamp ", active: true }],
    });
    const stamp = added.reasons.at(-1);
    if (!stamp) throw new Error("The new reason is missing.");
    expect(added.changes).toEqual([{ id: stamp.id, name: "No stamp", action: "created" }]);
    await save("stamped", "create");
    const before = await decide(first, "stamped", "reject", {
      reasons: [stamp.id, "invalid_entry"],
    });
    expect(before.actions.at(-1)?.reasons).toEqual([
      { id: stamp.id, name: "No stamp" },
      { id: "invalid_entry", name: null },
    ]);

    // Renames two, closes one of them, and moves the new one to the top.
    const changed = await saveRejectReasons(admin, {
      revision: added.revision,
      reasons: [
        { ...stamp, name: "Stamp missing", active: false },
        { ...invalid, name: "Typing error" },
        ...[insufficient, mismatch],
      ],
    });
    expect(changed.changes).toEqual([
      { id: stamp.id, name: "Stamp missing", action: "updated" },
      { id: stamp.id, name: "Stamp missing", action: "deactivated" },
      { id: "invalid_entry", name: "Typing error", action: "updated" },
      { id: stamp.id, name: "Stamp missing", action: "reordered" },
    ]);
    // The earlier decision still says what the reviewer had read.
    const again = await service.detail(first, await requestOf("stamped"));
    expect(again.actions.at(-1)?.reasons).toEqual(before.actions.at(-1)?.reasons);
    const { rows } = await pool.query(
      `SELECT a.reject_reason_names AS names FROM approval_actions a JOIN approval_requests r
        ON r.id = a.request_id WHERE a.organization_id = $1 AND r.record_id = 'stamped'
          AND a.action = 'rejected'`,
      [admin.orgId],
    );
    expect(rows).toEqual([{ names: { [stamp.id]: "No stamp" } }]);
    // The report shows the closed one too, with both names.
    const { reasons } = await usage({ processId: ids[0] });
    expect(reasons.find(({ reason }) => reason === stamp.id)).toEqual({
      ...{ reason: stamp.id, name: "Stamp missing", earlier: ["No stamp"] },
      ...{ active: false, records: 1 },
    });
    expect(reasons.find(({ reason }) => reason === "invalid_entry")).toMatchObject({
      ...{ name: "Typing error", earlier: [null], active: true, records: 3 },
    });
    // A reviewer is offered the open ones, in the order of the list.
    await save("offered", "create");
    const offered = await service.detail(first, await requestOf("offered"));
    expect(offered.rejectReasons).toEqual([
      { id: "invalid_entry", name: "Typing error" },
      { id: "data_insufficient", name: null },
      { id: "data_mismatch", name: null },
    ]);
    await expect(
      decide(first, "offered", "reject", { reasons: [stamp.id] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("keeps the list of reasons in order", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member } = await addTestMember(ctx, "member");
    const { reasons, revision } = await getRejectReasons(ctx);
    const more = (count: number, active = true) =>
      Array.from({ length: count }, (_, index) => ({ id: null, name: `R${index}`, active }));
    const refused = (list: RejectReasonInput["reasons"]) =>
      expect(saveRejectReasons(ctx, { revision, reasons: list })).rejects.toBeInstanceOf(
        ValidationError,
      );
    await refused([...reasons, ...more(8)]);
    await refused(reasons.slice(1));
    await refused([...reasons, { id: null, name: "  ", active: true }]);
    await refused([...reasons, ...more(1), { id: null, name: "r0", active: false }]);
    await expect(getRejectReasons(member)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveRejectReasons(member, { revision, reasons })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // Saving what is there changes nothing.
    expect((await saveRejectReasons(ctx, { revision, reasons })).changes).toEqual([]);
    // Ten open ones fit, and closed ones beside them.
    const full = [...reasons, ...more(7), { id: null, name: "Closed", active: false }];
    const both = await Promise.allSettled([
      saveRejectReasons(ctx, { revision, reasons: full }),
      saveRejectReasons(ctx, { revision, reasons: full }),
    ]);
    // Of two people who save at once one is told to load again.
    expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await getRejectReasons(ctx)).reasons).toHaveLength(11);
    await expect(saveRejectReasons(ctx, { revision, reasons })).rejects.toMatchObject({
      code: "conflict",
    });
    // Another organization has its own.
    expect((await getRejectReasons(admin)).reasons.map(({ name }) => name)).not.toContain("R0");
  });
});
