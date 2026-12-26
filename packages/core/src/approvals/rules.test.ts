import { describe, expect, it } from "vitest";
import type { RecordWriteEvent } from "../records/write-observer";
import {
  advanceStages,
  initialStages,
  matchingProcess,
  mayEditApproval,
  rejectionTarget,
  snapshotRule,
  stageOpeningOrder,
} from "./rules";
import {
  type ApprovalProcess,
  type ApprovalRule,
  approvalRuleSchema,
  createProcessSchema,
} from "./types";

const step = {
  name: "Stage",
  approvers: { kind: "record_owner" as const, refs: [] },
  rule: "any" as const,
};
const rule = (id: string, patch: Partial<ApprovalRule> = {}): ApprovalRule => ({
  ...approvalRuleSchema.parse({ steps: [step] }),
  id,
  ...patch,
});
const condition: ApprovalRule["criteria"] = {
  kind: "criteria",
  criteria: { field: "Amount", comparator: "greater_than", value: 100 },
};
const process = (id: string, rules: ApprovalRule[]): ApprovalProcess => ({
  id,
  kind: "approval",
  name: id,
  module: "Deals",
  trigger: "create_or_edit",
  active: true,
  position: 0,
  criteria: { kind: "all_records" },
  steps: [step],
  reviewFields: [],
  onApprove: [],
  onReject: [],
  rules,
  createdAt: "",
  updatedAt: "",
});
const write = (Amount: number): RecordWriteEvent => ({
  module: "Deals",
  kind: "create",
  record: { id: "record", fields: { Amount } },
  previous: undefined,
  label: "Record",
});

describe("approval rules", () => {
  it("uses the first match in rule order and then falls through to the next process", () => {
    const primary = process("primary", [rule("first", { criteria: condition }), rule("second")]);
    const fallback = process("fallback", [rule("fallback")]);
    expect(matchingProcess([primary, fallback], write(120), [])?.snapshot?.id).toBe("first");
    expect(matchingProcess([primary, fallback], write(50), [])?.snapshot?.position).toBe(2);
    expect(
      matchingProcess(
        [process("primary", [rule("first", { criteria: condition })]), fallback],
        write(50),
        [],
      )?.process.id,
    ).toBe("fallback");
    expect(matchingProcess([primary, fallback], write(120), ["primary"])?.process.id).toBe(
      "fallback",
    );
  });

  it("keeps a detached snapshot of stages, settings and actions", () => {
    const selected = rule("selected", {
      steps: [{ ...step, approvers: { kind: "users", refs: ["member-a"] } }],
      onApprove: [{ kind: "field_update", field: "Amount", value: 250 }],
    });
    const definition = process("definition", [selected]);
    const saved = snapshotRule(definition, selected, 1);
    definition.name = "Renamed";
    selected.steps[0]?.approvers.refs.push("member-b");
    selected.onApprove.length = 0;
    selected.approverEdit = { kind: "all" };
    expect(saved).toMatchObject({
      position: 1,
      processName: "definition",
      approverEdit: { kind: "off" },
      steps: [{ approvers: { refs: ["member-a"] } }],
      onApprove: [{ kind: "field_update", field: "Amount", value: 250 }],
    });
  });

  it("advances any, all in parallel and all in sequence independently", () => {
    const stages = [step, step, step];
    const any = rule("any", { flow: "any", steps: stages });
    const parallel = rule("parallel", { flow: "parallel", steps: stages });
    const sequential = rule("sequential", { flow: "sequential", steps: stages });
    expect(initialStages(any)).toEqual([1, 2, 3]);
    expect(advanceStages(any, initialStages(any), 2)).toEqual([]);
    expect(advanceStages(parallel, initialStages(parallel), 3)).toEqual([1, 2]);
    expect(advanceStages(parallel, [2], 2)).toEqual([]);
    expect(advanceStages(sequential, initialStages(sequential), 1)).toEqual([2]);
    expect(advanceStages(sequential, [3], 3)).toEqual([]);
  });

  it("automatically approves an empty stage before assigning stages it would close", () => {
    const any = rule("any", { flow: "any", steps: [step, step] });
    const open = initialStages(any);
    const assignments = new Map([
      [1, ["member"]],
      [2, []],
    ]);
    const [automatic] = stageOpeningOrder(any.flow, open, assignments);
    expect(automatic).toBe(2);
    expect(advanceStages(any, open, automatic ?? 0)).toEqual([]);
    expect(stageOpeningOrder("parallel", open, assignments)).toEqual([1, 2]);
  });

  it("returns to the configured earlier stage or ends the approval", () => {
    const current = rule("current", { rejectionScope: "current" });
    const choose = rule("choose", { rejectionScope: "choose" });
    expect(rejectionTarget(rule("all"), 4)).toBe(0);
    expect(rejectionTarget(current, 4)).toBe(3);
    expect(rejectionTarget(current, 1)).toBe(0);
    expect(rejectionTarget(choose, 4, 2)).toBe(2);
    expect(rejectionTarget(choose, 4, 0)).toBe(0);
    expect(rejectionTarget(choose, 4, 4)).toBeNull();
    expect(rejectionTarget(choose, 4)).toBeNull();
  });

  it("starts with editing off and limits the approver to the chosen fields", () => {
    const fresh = rule("new");
    expect(mayEditApproval(fresh, "pending", false, true, ["Amount"])).toBe(false);
    expect(mayEditApproval(fresh, "rejected", false, false)).toBe(true);
    const limited = rule("limited", {
      approverEdit: { kind: "fields", fields: ["Amount"] },
      editRejected: false,
    });
    expect(mayEditApproval(limited, "pending", false, true, ["Amount"])).toBe(true);
    expect(mayEditApproval(limited, "pending", false, true, ["Amount", "Owner"])).toBe(false);
    expect(mayEditApproval(limited, "pending", false, false, ["Amount"])).toBe(false);
    expect(mayEditApproval(limited, "pending", false, true)).toBe(false);
    expect(mayEditApproval(limited, "rejected", false, false)).toBe(false);
    expect(mayEditApproval(limited, "pending", true, false, ["Owner"])).toBe(true);
    expect(mayEditApproval(null, "pending", false, true, ["Owner"])).toBe(true);
  });

  it("enforces rule, stage and field limits when accepting setup data", () => {
    const base = { name: "Approval", module: "Deals", trigger: "create" };
    const valid = { steps: Array.from({ length: 10 }, () => step) };
    expect(createProcessSchema.safeParse({ ...base, rules: Array(25).fill(valid) }).success).toBe(
      true,
    );
    expect(createProcessSchema.safeParse({ ...base, rules: Array(26).fill(valid) }).success).toBe(
      false,
    );
    expect(approvalRuleSchema.safeParse({ steps: [...valid.steps, step] }).success).toBe(false);
    expect(
      approvalRuleSchema.safeParse({
        ...valid,
        approverEdit: {
          kind: "fields",
          fields: Array.from({ length: 26 }, (_, i) => `Field_${i}`),
        },
      }).success,
    ).toBe(false);
  });
});
