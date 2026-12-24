"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import { isAutomationModule } from "@crm/core/automation/model";
import type { RuleCriteria } from "@crm/core/automation/pattern";
import type {
  BlueprintModuleUsage,
  BlueprintRecordUsage,
  BlueprintRow,
  BlueprintUsage,
  CreateBlueprintInput,
  ExistingRecords,
  RecordChoice,
} from "@crm/core/blueprints";
import { isAppError, NotFoundError, type ValidationError } from "@crm/core/errors";
import { usagePeriod } from "@crm/core/usage-period";
import { requireActionPermission } from "@/lib/access/action-guard";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";
import { getBlueprintSetup } from "@/lib/blueprints";
import { requireOrgContext } from "@/lib/session";
import { loadChoices } from "@/modules/automation-rules/load";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { noteSettings } from "@/server/audit-log/record";
import type { BlueprintResult, BlueprintVersion } from "./types";

async function managed<T>(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<BlueprintResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    const { message, fields, internal } = errorLocalizer(await errorLanguage(ctx.userId));
    if (!isAppError(error)) {
      console.error("Blueprint change failed", error);
      return { ok: false, message: internal };
    }
    if (error.code !== "validation") return { ok: false, message: message(error) };
    const { fieldErrors, fieldErrorTexts } = error as ValidationError;
    const sentences = fields(error as ValidationError);
    return {
      ok: false,
      message: message(error),
      // A plain message is a code the screen has a sentence for; a keyed one is the sentence.
      fields: Object.fromEntries(
        Object.entries(fieldErrors).map(([path, codes]) => [
          path,
          codes.map((code, index) =>
            fieldErrorTexts?.[path]?.[index] ? (sentences[path]?.[index] ?? code) : code,
          ),
        ]),
      ),
    };
  }
}

const note = (
  ctx: OrgContext,
  action: AuditAction,
  { id, name, module }: { id: string; name: string; module: string },
) => noteSettings(ctx, { area: "blueprints", action, module, targetId: id, targetName: name });

/** What the editors offer to choose from; fields and people differ per module. */
export async function loadModuleChoices(
  orgSlug: string,
  module: string,
): Promise<BlueprintResult<EditorChoices>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    if (!isAutomationModule(module)) throw new NotFoundError();
    return loadChoices(ctx, module);
  });
}

export async function createBlueprint(
  orgSlug: string,
  input: CreateBlueprintInput,
): Promise<BlueprintResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const created = await getBlueprintSetup().create(ctx, input);
    await note(ctx, "created", created);
    return created.id;
  });
}

export async function saveBlueprintDraft(
  orgSlug: string,
  id: string,
  revision: number,
  input: BlueprintVersion,
): Promise<BlueprintResult<BlueprintRow>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getBlueprintSetup().saveDraft(ctx, id, revision, input);
    await note(ctx, "updated", saved);
    return saved;
  });
}

export async function publishBlueprint(
  orgSlug: string,
  id: string,
  revision: number,
  input: BlueprintVersion,
  existing: ExistingRecords,
): Promise<BlueprintResult<{ blueprint: BlueprintRow; released: number }>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const result = await getBlueprintSetup().publish(ctx, id, revision, input, existing);
    await note(ctx, "published", result.blueprint);
    return result;
  });
}

export async function discardBlueprintDraft(
  orgSlug: string,
  id: string,
  revision: number,
): Promise<BlueprintResult<BlueprintRow>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getBlueprintSetup().discardDraft(ctx, id, revision);
    await note(ctx, "updated", saved);
    return saved;
  });
}

export async function setBlueprintEnabled(
  orgSlug: string,
  id: string,
  enabled: boolean,
  existing: ExistingRecords = "keep",
): Promise<BlueprintResult<number>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const result = await getBlueprintSetup().setEnabled(ctx, id, enabled, existing);
    await note(ctx, enabled ? "activated" : "deactivated", result.blueprint);
    return result.released;
  });
}

export async function deleteBlueprint(orgSlug: string, id: string): Promise<BlueprintResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await note(ctx, "deleted", { id, ...(await getBlueprintSetup().remove(ctx, id)) });
  });
}

export async function copyBlueprint(
  orgSlug: string,
  id: string,
  name: string,
): Promise<BlueprintResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const copy = await getBlueprintSetup().copy(ctx, id, name);
    await note(ctx, "cloned", copy);
    return copy.id;
  });
}

export async function reorderBlueprints(
  orgSlug: string,
  module: string,
  ids: readonly string[],
): Promise<BlueprintResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await getBlueprintSetup().reorder(ctx, module, ids);
    await noteSettings(ctx, { area: "blueprints", action: "reordered", module });
  });
}

export async function findBlueprintRecords(
  orgSlug: string,
  id: string,
  mode: "include" | "exclude",
  criteria: RuleCriteria | null,
  search: string,
): Promise<BlueprintResult<{ records: RecordChoice[]; total: number }>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getBlueprintSetup().candidates(ctx, id, mode, criteria, search);
  });
}

/** Puts existing records into a blueprint or takes them out; returns how many. */
export async function moveBlueprintRecords(
  orgSlug: string,
  id: string,
  mode: "include" | "exclude",
  recordIds: readonly string[],
): Promise<BlueprintResult<number>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const setup = getBlueprintSetup();
    const count = await setup[mode](ctx, id, recordIds);
    if (count) await note(ctx, "updated", await setup.get(ctx, id));
    return count;
  });
}

/** The figures of the usage tab; every call checks who asks. */
export async function loadBlueprintUsage(
  orgSlug: string,
  period: string,
): Promise<BlueprintResult<BlueprintUsage[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getBlueprintSetup().usage(ctx, usagePeriod(period));
  });
}

export async function loadBlueprintModules(
  orgSlug: string,
): Promise<BlueprintResult<BlueprintModuleUsage[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getBlueprintSetup().usageModules(ctx);
  });
}

export async function loadBlueprintRecordUsage(
  orgSlug: string,
  id: string,
  period: string,
): Promise<BlueprintResult<BlueprintRecordUsage>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getBlueprintSetup().usageRecords(ctx, id, usagePeriod(period));
  });
}
