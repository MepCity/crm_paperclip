import type { ApprovalProcess } from "./types";

/** A stored process for the screen tests. */
export function testProcess(overrides: Partial<ApprovalProcess> = {}): ApprovalProcess {
  return {
    id: "process-1",
    kind: "approval",
    name: "Big deals",
    module: "Deals",
    trigger: "create_or_edit",
    active: true,
    criteria: { kind: "all_records" },
    steps: [{ name: "Manager", approvers: { kind: "roles", refs: ["admin"] }, rule: "any" }],
    reviewFields: [],
    onApprove: [],
    onReject: [],
    position: 1,
    createdAt: "2026-11-05T08:00:00Z",
    updatedAt: "2026-11-05T08:00:00Z",
    ...overrides,
  };
}
