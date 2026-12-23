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
/** Does a change of a circuit and notes it; `work` checks the permission first. */
const changed = (
  orgSlug: string,
  action: AuditAction,
  work: (ctx: OrgContext) => Promise<Circuit>,
): Promise<Result<Circuit>> =>
  answered(orgSlug, async (ctx) => {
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
  return changed(orgSlug, "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getCircuits().create(ctx, head, t("circuits.newState", { count: 1 }));
  });
}

export async function saveCircuitDraft(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<Circuit>> {
  return changed(orgSlug, "updated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getCircuits().saveDraft(ctx, id, revision, input);
  });
}

export async function publishCircuit(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<Circuit>> {
  return changed(orgSlug, "published", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getCircuits().publish(ctx, id, revision, input);
  });
}

export async function discardCircuitDraft(
  orgSlug: string,
  id: string,
  revision: number,
): Promise<Result<Circuit>> {
  return changed(orgSlug, "updated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getCircuits().discardDraft(ctx, id, revision);
  });
}

export async function setCircuitActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<Result<Circuit>> {
  return changed(orgSlug, active ? "activated" : "deactivated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getCircuits().setActive(ctx, id, active);
  });
}

export async function deleteCircuit(orgSlug: string, id: string): Promise<Result<Circuit>> {
  return changed(orgSlug, "deleted", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getCircuits().remove(ctx, id);
  });
}

/** Runs what is in the editor, in the name of whoever asks; the answer is the new run's id. */
export async function testCircuit(
  orgSlug: string,
  id: string,
  input: { definition: CircuitDefinition; input: unknown; name: string },
): Promise<Result<string>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const { circuit, runId } = await getCircuits().test(ctx, id, input);
    await note(ctx, "run_started", circuit);
    return runId;
  });
}

export async function rerunCircuit(orgSlug: string, runId: string): Promise<Result<string>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const started = await getCircuits().rerun(ctx, runId);
    await note(ctx, "run_started", started.circuit);
    return started.runId;
  });
}

export async function stopCircuitRun(orgSlug: string, runId: string): Promise<Result<CircuitRun>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const { circuitId: id, circuitName: name } = await getCircuits().stop(ctx, runId);
    await note(ctx, "run_stopped", { id, name });
    return getCircuits().run(ctx, runId);
  });
}

export async function retryCircuitRun(orgSlug: string, runId: string): Promise<Result<CircuitRun>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const { circuitId: id, circuitName: name } = await getCircuits().retry(ctx, runId);
    await note(ctx, "run_continued", { id, name });
    return getCircuits().run(ctx, runId);
  });
}

export async function loadCircuitRun(orgSlug: string, runId: string): Promise<Result<CircuitRun>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getCircuits().run(ctx, runId);
  });
}
