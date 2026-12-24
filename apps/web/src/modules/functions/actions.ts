"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type {
  FunctionCode,
  FunctionInput,
  FunctionRun,
  FunctionRunSummary,
  FunctionVersion,
  StoredFunction,
} from "@crm/core/functions/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getFunctions } from "@/lib/functions";
import { noteSettings } from "@/server/audit-log/record";
import { answered, type Result } from "./result";

/** The code itself stays out of the audit log; the versions of the function have it. */
const note = (ctx: OrgContext, action: AuditAction, { id, name }: { id: string; name: string }) =>
  noteSettings(ctx, { area: "functions", action, targetId: id, targetName: name });

// The service asks for an administrator on every call; the profile key alone is not enough.

export async function saveFunctionDetails(
  orgSlug: string,
  input: FunctionInput,
  existing?: { id: string; revision: number },
): Promise<Result<StoredFunction>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = existing
      ? await getFunctions().rename(ctx, existing.id, input, existing.revision)
      : await getFunctions().create(ctx, input);
    await note(ctx, existing ? "updated" : "created", saved);
    return saved;
  });
}

export async function saveFunctionCode(
  orgSlug: string,
  id: string,
  code: FunctionCode,
  revision: number,
): Promise<Result<StoredFunction>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getFunctions().save(ctx, id, code, revision);
    if (saved.revision !== revision) await note(ctx, "updated", saved);
    return saved;
  });
}

export async function restoreFunction(
  orgSlug: string,
  id: string,
  version: number,
  revision: number,
): Promise<Result<StoredFunction>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getFunctions().restore(ctx, id, version, revision);
    if (saved.revision !== revision) await note(ctx, "restored", saved);
    return saved;
  });
}

export async function deleteFunction(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const gone = await getFunctions().get(ctx, id);
    await getFunctions().remove(ctx, id);
    await note(ctx, "deleted", gone);
    return null;
  });
}

export async function testFunction(
  orgSlug: string,
  id: string,
  code: FunctionCode,
  values: Record<string, unknown>,
): Promise<Result<FunctionRun>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getFunctions().test(ctx, id, code, values);
  });
}

export async function loadFunctionRuns(
  orgSlug: string,
  filter: { functionId?: string; scheduleId?: string },
): Promise<Result<FunctionRunSummary[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getFunctions().runs(ctx, filter);
  });
}

/** Starts failed runs again; says how many begin and why the others do not. */
export async function runFunctionsAgain(
  orgSlug: string,
  ids: readonly string[],
): Promise<Result<{ started: number; secret: number; repeated: number }>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const { started, ...left } = await getFunctions().runAgain(ctx, ids);
    // One entry per function, however many of its runs began.
    for (const fn of new Map(started.map((item) => [item.id, item])).values())
      await note(ctx, "run_started", fn);
    return { started: started.length, ...left };
  });
}

export async function loadFunctionRun(orgSlug: string, id: string): Promise<Result<FunctionRun>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getFunctions().getRun(ctx, id);
  });
}

export async function loadFunctionVersions(
  orgSlug: string,
  id: string,
): Promise<Result<FunctionVersion[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getFunctions().versions(ctx, id);
  });
}

export async function loadFunctionVersion(
  orgSlug: string,
  id: string,
  version: number,
): Promise<Result<FunctionCode>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getFunctions().version(ctx, id, version);
  });
}
