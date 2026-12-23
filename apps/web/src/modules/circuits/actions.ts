"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { Circuit, CircuitDefinition, CircuitHead, CircuitRun } from "@crm/core/circuits";
import { getUiTranslations } from "@/i18n/request";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getCircuits } from "@/lib/circuits";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

const note = (ctx: OrgContext, action: AuditAction, { id, name }: Pick<Circuit, "id" | "name">) =>
  noteSettings(ctx, { area: "circuits", action, targetId: id, targetName: name });
const managed = <T>(orgSlug: string, work: (ctx: OrgContext) => Promise<T>) =>
  answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return work(ctx);
  });
const changed = (
  orgSlug: string,
  action: AuditAction,
  work: (ctx: OrgContext) => Promise<Circuit>,
): Promise<Result<Circuit>> =>
  managed(orgSlug, async (ctx) => {
    const circuit = await work(ctx);
    await note(ctx, action, circuit);
    return circuit;
  });

interface Input {
  head: CircuitHead;
  definition: CircuitDefinition;
}

export async function createCircuit(orgSlug: string, head: CircuitHead): Promise<Result<Circuit>> {
  const t = await getUiTranslations();
  return changed(orgSlug, "created", (ctx) =>
    getCircuits().create(ctx, head, t("circuits.newState", { count: 1 })),
  );
}

export async function saveCircuitDraft(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<Circuit>> {
  return changed(orgSlug, "updated", (ctx) => getCircuits().saveDraft(ctx, id, revision, input));
}

export async function publishCircuit(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<Circuit>> {
  return changed(orgSlug, "published", (ctx) => getCircuits().publish(ctx, id, revision, input));
}

export async function discardCircuitDraft(
  orgSlug: string,
  id: string,
  revision: number,
): Promise<Result<Circuit>> {
  return changed(orgSlug, "updated", (ctx) => getCircuits().discardDraft(ctx, id, revision));
}

export async function setCircuitActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<Result<Circuit>> {
  return changed(orgSlug, active ? "activated" : "deactivated", (ctx) =>
    getCircuits().setActive(ctx, id, active),
  );
}

export async function deleteCircuit(orgSlug: string, id: string): Promise<Result<Circuit>> {
  return changed(orgSlug, "deleted", (ctx) => getCircuits().remove(ctx, id));
}

/** Runs what is in the editor, in the name of whoever asks; the answer is the new run's id. */
export async function testCircuit(
  orgSlug: string,
  id: string,
  input: { definition: CircuitDefinition; input: unknown; name: string },
): Promise<Result<string>> {
  return managed(orgSlug, async (ctx) => {
    const { circuit, runId } = await getCircuits().test(ctx, id, input);
    await note(ctx, "run_started", circuit);
    return runId;
  });
}

export async function rerunCircuit(orgSlug: string, runId: string): Promise<Result<string>> {
  return managed(orgSlug, async (ctx) => {
    const started = await getCircuits().rerun(ctx, runId);
    await note(ctx, "run_started", started.circuit);
    return started.runId;
  });
}

async function steered(
  orgSlug: string,
  runId: string,
  action: "run_stopped" | "run_continued",
): Promise<Result<CircuitRun>> {
  return managed(orgSlug, async (ctx) => {
    const circuits = getCircuits();
    const run =
      action === "run_stopped" ? await circuits.stop(ctx, runId) : await circuits.retry(ctx, runId);
    await note(ctx, action, { id: run.circuitId, name: run.circuitName });
    return circuits.run(ctx, runId);
  });
}
export async function stopCircuitRun(orgSlug: string, runId: string): Promise<Result<CircuitRun>> {
  return steered(orgSlug, runId, "run_stopped");
}
export async function retryCircuitRun(orgSlug: string, runId: string): Promise<Result<CircuitRun>> {
  return steered(orgSlug, runId, "run_continued");
}

export async function loadCircuitRun(orgSlug: string, runId: string): Promise<Result<CircuitRun>> {
  return managed(orgSlug, (ctx) => getCircuits().run(ctx, runId));
}
