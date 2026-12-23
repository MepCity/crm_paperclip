"use server";

import { type OrgContext, parseEnv } from "@crm/core";
import { LocalDiskBlobStore } from "@crm/core/attachments";
import type { AuditAction } from "@crm/core/audit-log";
import {
  addRequest,
  closeRequest,
  complianceOverview,
  type ErasePreview,
  type EraseResult,
  erasePerson,
  makeLink,
  noteDownload,
  type OverviewFilter,
  overviewRecords,
  previewErase,
  recordConsent,
  recordsOfPerson,
  saveComplianceSettings,
  saveHealthSettings,
  setBasis,
  setStopped,
} from "@crm/core/compliance";
import type {
  Basis,
  ComplianceInput,
  ComplianceSettings,
  ConsentInput,
  HealthInput,
  HealthSettings,
  RequestType,
} from "@crm/core/compliance/model";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getTransferService } from "@/lib/api/transfer-route";
import { getRecordService } from "@/lib/records";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import type { Overview } from "./types";

// The service also checks the right to the record itself, on every call.

const audited = (ctx: OrgContext, action: AuditAction, module?: string) =>
  noteSettings(ctx, { area: "compliance", action, ...(module ? { module } : {}) });

export async function saveSettings(
  orgSlug: string,
  input: ComplianceInput,
  revision: number,
): Promise<Result<ComplianceSettings>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    const { settings, before } = await saveComplianceSettings(ctx, input, revision);
    await audited(
      ctx,
      settings.enabled === before.enabled
        ? "updated"
        : settings.enabled
          ? "activated"
          : "deactivated",
    );
    return settings;
  });
}

export async function saveHealth(
  orgSlug: string,
  input: HealthInput,
  revision: number,
): Promise<Result<HealthSettings>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    const { settings, before } = await saveHealthSettings(ctx, input, revision);
    await audited(
      ctx,
      settings.enabled === before.enabled
        ? "updated"
        : settings.enabled
          ? "activated"
          : "deactivated",
    );
    return settings;
  });
}

export async function loadOverview(orgSlug: string): Promise<Result<Overview>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    return complianceOverview(ctx);
  });
}

export async function loadOverviewRecords(
  orgSlug: string,
  module: string,
  filter: OverviewFilter,
): Promise<Result<{ total: number; records: { id: string; name: string }[] }>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    return overviewRecords(ctx, module, filter);
  });
}

export async function finishRequest(
  orgSlug: string,
  id: string,
  remove: boolean,
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    await closeRequest(ctx, id, remove);
    return null;
  });
}

export async function changeBasis(
  orgSlug: string,
  module: string,
  ids: string[],
  basis: Basis,
  note: string,
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { module, action: "edit" });
    await setBasis(ctx, module, ids, basis, note);
    return null;
  });
}

export async function writeConsent(
  orgSlug: string,
  module: string,
  id: string,
  input: ConsentInput,
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { module, action: "edit" });
    await recordConsent(ctx, module, id, input);
    return null;
  });
}

/** The address for the person. It is shown once: only its hash is stored. */
export async function createLink(
  orgSlug: string,
  module: string,
  id: string,
  input: { purpose: "consent" | "request"; types: RequestType[]; language: "tr" | "en" },
): Promise<Result<{ url: string; expiresAt: string }>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { module, action: "edit" });
    const { token, expiresAt } = await makeLink(ctx, module, id, input);
    return { url: `${new URL(parseEnv(process.env).APP_URL).origin}/privacy/${token}`, expiresAt };
  });
}

export async function writeRequest(
  orgSlug: string,
  module: string,
  id: string,
  type: RequestType,
  note: string,
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { module, action: "edit" });
    await addRequest(ctx, module, id, type, note);
    return null;
  });
}

export async function changeStopped(
  orgSlug: string,
  module: string,
  id: string,
  stopped: boolean,
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    await setStopped(ctx, module, id, stopped);
    await audited(ctx, "updated", module);
    return null;
  });
}

export interface PersonFile {
  module: string;
  name: string;
  fields: readonly FieldDefinition[];
  values: RecordData["fields"];
}

/** Everything the records of the person say, as far as the administrator may see it. */
export async function readPerson(
  orgSlug: string,
  module: string,
  id: string,
  type: "access" | "export",
): Promise<Result<PersonFile[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    const people = await recordsOfPerson(ctx, module, id);
    const records = getRecordService(ctx);
    const files = await Promise.all(
      people.map(async (person) => ({
        module: person.module,
        name: person.name,
        fields: (await records.getModule(person.module)).fields,
        values: (await records.get(person.module, person.id)).fields,
      })),
    );
    await noteDownload(ctx, module, id, type);
    await audited(ctx, "downloaded", module);
    return files;
  });
}

export async function loadErase(
  orgSlug: string,
  module: string,
  id: string,
): Promise<Result<ErasePreview>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    return previewErase(ctx, module, id);
  });
}

export async function erase(
  orgSlug: string,
  module: string,
  id: string,
  options: { block: boolean; expected: number },
): Promise<Result<EraseResult>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageCompliance" });
    const result = await erasePerson(ctx, new LocalDiskBlobStore(), module, id, options);
    // The history already says that the export files are gone; the runtime repeats this if it fails.
    await getTransferService()
      .clean(ctx)
      .catch((error) => console.error("Export files of an erased person remain", error));
    // No name and no number of the record: the entry must not lead back to the person.
    await audited(ctx, "purged", module);
    return result;
  });
}
