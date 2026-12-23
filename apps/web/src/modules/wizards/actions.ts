"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import { isAppError, NotFoundError, type ValidationError } from "@crm/core/errors";
import { isWizardModule, type Wizard, type WizardInput } from "@crm/core/wizards/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";
import { getAutomationRules } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import type { RunsResult } from "@/modules/automation-rules/types";
import { noteSettings } from "@/server/audit-log/record";
import { getWizards, wizardFieldsOf } from "@/server/wizards";
import type { WizardResult } from "./types";

async function managed<T>(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<WizardResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    const { message, fields, internal } = errorLocalizer(await errorLanguage(ctx.userId));
    if (!isAppError(error)) {
      console.error("Wizard change failed", error);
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

const note = (ctx: OrgContext, action: AuditAction, { id, name, module }: Wizard) =>
  noteSettings(ctx, { area: "wizards", action, module, targetId: id, targetName: name });

/** Sections of a module's form that can become screens. */
export async function loadWizardSections(
  orgSlug: string,
  module: string,
): Promise<WizardResult<string[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    if (!isWizardModule(module)) throw new NotFoundError();
    const metadata = await getRecordService(ctx).getModule(module);
    return wizardFieldsOf(metadata).sections.map(({ title }) => title);
  });
}

export async function saveWizard(
  orgSlug: string,
  input: WizardInput,
  existing?: { id: string; revision: number },
): Promise<WizardResult<Wizard>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const wizard = await getWizards().save(ctx, input, existing);
    await note(ctx, existing ? "updated" : "created", wizard);
    return wizard;
  });
}

export async function setWizardEnabled(
  orgSlug: string,
  id: string,
  enabled: boolean,
): Promise<WizardResult> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const wizard = await getWizards().setEnabled(ctx, id, enabled);
    await note(ctx, enabled ? "activated" : "deactivated", wizard);
    return null;
  });
}

export async function copyWizard(orgSlug: string, id: string, name: string): Promise<WizardResult> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    await note(ctx, "created", await getWizards().copy(ctx, id, name));
    return null;
  });
}

export async function deleteWizard(orgSlug: string, id: string): Promise<WizardResult> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    await note(ctx, "deleted", await getWizards().remove(ctx, id));
    return null;
  });
}

export async function setDefaultWizard(
  orgSlug: string,
  module: string,
  profileId: string,
  wizardId: string | null,
): Promise<WizardResult> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const wizard = await getWizards().setDefault(ctx, module, profileId, wizardId);
    if (wizard) await note(ctx, "updated", wizard);
    return null;
  });
}

/** The latest actions that save buttons started. */
export async function loadWizardRuns(orgSlug: string): Promise<RunsResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return { ok: true, value: await getAutomationRules().wizardRuns(ctx) };
  } catch (error) {
    if (!isAppError(error)) console.error("Wizard log could not be read", error);
    return { ok: false, code: isAppError(error) ? "forbidden" : "error" };
  }
}
