import { sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import { expandPeople } from "../automation/people";
import { getNotificationService } from "../notifications";
import type { Transaction } from "../tenancy/types";
import { type ApprovalView, approvalView, type Decision } from "./calculate";
import type { Balanced, StoredPlan } from "./store";

export interface Approvers {
  /** Members behind every step of the approval. */
  people: string[][];
  /** Administrators decide where nobody else is left. */
  stand: string[];
}

export async function approversOf(
  tx: Transaction,
  orgId: string,
  plan: Pick<StoredPlan, "approval">,
): Promise<Approvers> {
  const people: string[][] = [];
  for (const { kind, id } of plan.approval.steps)
    people.push(await expandPeople(tx, orgId, [{ kind, id }]));
  const admins = rowsOf(
    await tx.execute(sql`SELECT user_id FROM memberships
      WHERE organization_id = ${orgId} AND role = 'admin' ORDER BY user_id`),
  );
  return { people, stand: admins.map((row) => String(row.user_id)) };
}

export const viewOf = (
  plan: Pick<StoredPlan, "approval">,
  { people, stand }: Approvers,
  commission: Pick<Balanced, "recipientKind" | "recipientId" | "round">,
  decisions: readonly Decision[],
): ApprovalView =>
  approvalView(
    plan.approval,
    people,
    decisions.filter(({ round }) => round === commission.round),
    commission.recipientKind === "user" ? commission.recipientId : null,
    stand,
  );

/** One notice for each approver, however many incentives a run left them. */
export async function notifyApprovers(
  tx: Transaction,
  orgId: string,
  plan: StoredPlan,
  waiting: readonly Balanced[],
): Promise<void> {
  if (!waiting.length) return;
  const approvers = await approversOf(tx, orgId, plan);
  const counts = new Map<string, number>();
  for (const commission of waiting)
    for (const holder of new Set(
      viewOf(plan, approvers, commission, []).seats.flatMap(({ state, holder: user }) =>
        state === "open" ? [user] : [],
      ),
    ))
      counts.set(holder, (counts.get(holder) ?? 0) + 1);
  await notifyHolders(tx, orgId, plan, counts, null);
}

export async function notifyHolders(
  tx: Transaction,
  orgId: string,
  plan: Pick<StoredPlan, "id" | "partners">,
  counts: ReadonlyMap<string, number>,
  actorUserId: string | null,
): Promise<void> {
  for (const [holder, count] of counts)
    await getNotificationService().notify(tx, orgId, {
      recipients: [holder],
      kind: "incentive_approval",
      subject: { planId: plan.id, count, ...(plan.partners ? { partners: true } : {}) },
      actorUserId,
    });
}
