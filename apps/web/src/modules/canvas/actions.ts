"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import { CanvasStaleError } from "@crm/core/canvas";
import type {
  CanvasAssignments,
  CanvasForEditor,
  CanvasPlace,
  CanvasVersion,
  EditorDefinition,
} from "@crm/core/canvas/model";
import { isAppError, type ValidationError } from "@crm/core/errors";
import { requireActionPermission } from "@/lib/access/action-guard";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";
import { getCanvas } from "@/lib/canvas";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";
import type { CanvasResult, SavedCanvas } from "./types";

async function managed<T>(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<CanvasResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    const { message, fields, internal } = errorLocalizer(await errorLanguage(ctx.userId));
    if (!isAppError(error)) {
      console.error("Canvas change failed", error);
      return { ok: false, message: internal };
    }
    return {
      ok: false,
      message: message(error),
      ...(error.code === "validation" ? { fields: fields(error as ValidationError) } : {}),
      ...(error instanceof CanvasStaleError
        ? {
            stale: { revision: error.revision, savedBy: error.savedBy, savedAt: error.savedAt },
          }
        : {}),
    };
  }
}

const note = (
  ctx: OrgContext,
  action: AuditAction,
  { id, name, module }: { id: string; name: string; module: string },
) => noteSettings(ctx, { area: "canvas", action, module, targetId: id, targetName: name });
const saved = ({ id, name, revision }: CanvasForEditor): SavedCanvas => ({ id, name, revision });

export async function createCanvas(
  orgSlug: string,
  input: { place: CanvasPlace; name: string; definition: EditorDefinition; from?: string },
): Promise<CanvasResult<SavedCanvas>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const id = await getCanvas().create(ctx, input);
    const design = await getCanvas().get(ctx, id);
    await note(ctx, "created", design);
    return saved(design);
  });
}

export async function saveCanvas(
  orgSlug: string,
  id: string,
  revision: number,
  input: { name?: string; definition: EditorDefinition },
): Promise<CanvasResult<SavedCanvas>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const design = await getCanvas().save(ctx, id, revision, input);
    await note(ctx, "updated", design);
    return saved(design);
  });
}

export async function renameCanvas(
  orgSlug: string,
  id: string,
  revision: number,
  name: string,
): Promise<CanvasResult<null>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    await note(ctx, "updated", await getCanvas().rename(ctx, id, revision, name));
    return null;
  });
}

export async function copyCanvas(
  orgSlug: string,
  id: string,
  name: string,
): Promise<CanvasResult<SavedCanvas>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const design = await getCanvas().get(ctx, await getCanvas().copy(ctx, id, name));
    await note(ctx, "cloned", design);
    return saved(design);
  });
}

export async function setCanvasEnabled(
  orgSlug: string,
  id: string,
  enabled: boolean,
): Promise<CanvasResult<null>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const design = await getCanvas().setEnabled(ctx, id, enabled);
    await note(ctx, enabled ? "activated" : "deactivated", design);
    return null;
  });
}

export async function deleteCanvas(orgSlug: string, id: string): Promise<CanvasResult<null>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    await note(ctx, "deleted", await getCanvas().remove(ctx, id));
    return null;
  });
}

export async function loadCanvas(
  orgSlug: string,
  id: string,
): Promise<CanvasResult<CanvasForEditor>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getCanvas().get(ctx, id);
  });
}

export async function loadCanvasVersions(
  orgSlug: string,
  id: string,
): Promise<CanvasResult<CanvasVersion[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getCanvas().versions(ctx, id);
  });
}

export async function loadCanvasVersion(
  orgSlug: string,
  id: string,
  revision: number,
): Promise<CanvasResult<EditorDefinition>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getCanvas().version(ctx, id, revision);
  });
}

export async function restoreCanvasVersion(
  orgSlug: string,
  id: string,
  revision: number,
  old: number,
): Promise<CanvasResult<SavedCanvas>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const design = await getCanvas().restore(ctx, id, revision, old);
    await note(ctx, "restored", design);
    return saved(design);
  });
}

/** Fits a design from a file to a module; nothing is stored before the editor saves it. */
export async function fitCanvas(
  orgSlug: string,
  place: CanvasPlace,
  definition: unknown,
): Promise<CanvasResult<{ definition: EditorDefinition; dropped: number }>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getCanvas().fit(ctx, place, definition);
  });
}

export async function loadCanvasAssignments(
  orgSlug: string,
  module: string,
  layoutId: string,
  kind: "detail" | "form" = "detail",
): Promise<CanvasResult<CanvasAssignments>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getCanvas().assignments(ctx, module, layoutId, kind);
  });
}

export async function assignCanvas(
  orgSlug: string,
  place: { module: string; layoutId: string; name: string; kind?: "detail" | "form" },
  before: CanvasAssignments,
  after: CanvasAssignments,
): Promise<CanvasResult<CanvasAssignments>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const { module, layoutId, name, kind } = place;
    const stored = await getCanvas().assign(ctx, module, layoutId, before, after, kind);
    await note(ctx, "updated", { id: layoutId, name, module });
    return stored;
  });
}
