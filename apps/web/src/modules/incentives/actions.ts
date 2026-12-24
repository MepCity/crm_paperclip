"use server";

import { type OrgContext, storedNames } from "@crm/core";
import { loggedModule, throughChannel } from "@crm/core/access";
import type { AuditAction } from "@crm/core/audit-log";
import type { CommissionFilter, CommissionLine, CommissionView } from "@crm/core/incentives";
import type { PlanInput } from "@crm/core/incentives/model";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import { incentives } from "@/server/incentives";

const MINE =
  "Everybody has incentives of their own; the service limits them to theirs, their team's, those that wait for them and, for who manages partners, those of partners.";

export async function readCommission(orgSlug: string, id: string): Promise<Result<CommissionView>> {
  declareActionExempt("memberOnly", MINE);
  return answered(orgSlug, (ctx) => incentives().commission(ctx, id));
}

export async function exportCommissions(
  orgSlug: string,
  filter: CommissionFilter,
): Promise<Result<CommissionLine[]>> {
  declareActionExempt("memberOnly", MINE);
  // The rows become a file, so the limits of exports hold for the names of the sales.
  return answered(orgSlug, (ctx) =>
    throughChannel(
      "export",
      async () => (await incentives().commissions(storedNames(ctx), { ...filter, all: true })).rows,
    ),
  );
}

export async function decide(
  orgSlug: string,
  id: string,
  input: Parameters<ReturnType<typeof incentives>["decide"]>[2],
): Promise<Result<null>> {
  declareActionExempt("memberOnly", MINE);
  return answered(orgSlug, async (ctx) => {
    await incentives().decide(ctx, id, input);
    return null;
  });
}

/** Approves several one by one; answers how many could not be approved. */
export async function approveMany(
  orgSlug: string,
  chosen: readonly { id: string; round: number }[],
): Promise<Result<number>> {
  declareActionExempt("memberOnly", MINE);
  return answered(orgSlug, async (ctx) => {
    let failed = 0;
    for (const { id, round } of chosen.slice(0, 200))
      await incentives()
        .decide(ctx, id, { round, decision: "approve" })
        .catch(() => {
          failed += 1;
        });
    return failed;
  });
}

/** Which of the two a plan or an amount asks for, the service knows. */
const EITHER = { anyOf: [{ admin: "manageIncentives" }, { admin: "managePartners" }] } as const;

export async function resubmit(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, EITHER);
    await incentives().resubmit(ctx, id);
    return null;
  });
}

export async function setPaid(
  orgSlug: string,
  ids: readonly string[],
  input: { paid: boolean; paidOn?: string; note?: string },
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, EITHER);
    await incentives().setPaid(ctx, ids, input);
    return null;
  });
}

const noted = (
  ctx: OrgContext,
  action: AuditAction,
  targetId: string,
  targetName: string,
  module?: string,
) =>
  noteSettings(ctx, {
    ...{ area: "incentives", action, targetId, targetName },
    ...(module ? { module } : {}),
  });

/** Stores a plan; answers with its id and version. */
export async function savePlan(
  orgSlug: string,
  id: string | null,
  input: PlanInput,
  version?: number,
): Promise<Result<{ id: string; version: number }>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, EITHER);
    const saved = await incentives().savePlan(ctx, id, input, version);
    // Named only for a team module: the log then keeps the plan from those outside it.
    const team = await loggedModule(ctx, [null, input.event.module]);
    await noted(ctx, id ? "updated" : "created", saved, input.name, team);
    return { id: saved, version: (await incentives().plan(ctx, saved)).version };
  });
}

/** Starts a plan, or answers with the names of the plans it overlaps with. */
export async function activatePlan(
  orgSlug: string,
  id: string,
  name: string,
  overlap: boolean,
): Promise<Result<string[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, EITHER);
    const { overlaps } = await incentives().activate(ctx, id, { overlap });
    if (!overlaps.length) await noted(ctx, "activated", id, name);
    return overlaps;
  });
}

export async function endPlan(orgSlug: string, id: string, name: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, EITHER);
    await incentives().endPlan(ctx, id);
    await noted(ctx, "deactivated", id, name);
    return null;
  });
}

export async function removePlan(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, EITHER);
    const name = await incentives().removePlan(ctx, id);
    await noted(ctx, "deleted", id, name);
    return null;
  });
}
