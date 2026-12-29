import type {
  MassMailCounts,
  MassMailRecipient,
  MassMailSkip,
  MassMailStatus,
  MassMailStop,
} from "@crm/core/mass-mail/model";
import { type ApiFetchFn, apiFetch } from "@/lib/api/client/fetch";

export interface MassMailItem {
  id: string;
  templateName: string;
  hasTemplate: boolean;
  isList: boolean;
  listName: string;
  status: MassMailStatus;
  stopReason: MassMailStop | null;
  scheduledAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdBy: string;
  isMine: boolean;
  canDelete: boolean;
  counts: MassMailCounts;
}
export type Audience = { ids: readonly string[] } | { viewId: string };
export interface AudiencePreview {
  total: number;
  ready: number;
  skipped: Partial<Record<MassMailSkip, number>>;
  /** Messages the organization may still send today. */
  left: number;
  /** Null when the person has no usable sender. */
  sender: { mailboxId: string; address: string; name: string } | null;
  canChoose?: boolean;
  defaultUnavailable?: boolean;
  /** Nobody can be written to while it is closed. */
  sending?: "closed" | "test" | "open";
  senders?: NonNullable<AudiencePreview["sender"]>[];
}
export interface RecipientRow extends Pick<MassMailRecipient, "position" | "state" | "reason"> {
  /** Null: the reader may not see the record, or the person was erased. */
  record: { id: string; name: string } | null;
}

const BASE = "/crm/v2.2/mass_emails";

export function createMassMailPort(
  orgSlug: string,
  module: string,
  call: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
) {
  const ofModule = `?module=${encodeURIComponent(module)}`;
  const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
  return {
    list: () =>
      call(`${BASE}${ofModule}`) as Promise<{
        data: MassMailItem[];
        left: number;
        sending?: AudiencePreview["sending"];
      }>,
    async preview(audience: Audience) {
      const body = await call(`${BASE}/audience${ofModule}`, { method: "POST", body: audience });
      return (body as { data: AudiencePreview }).data;
    },
    async create(input: {
      audience: Audience;
      templateId: string;
      mailboxId?: string;
      scheduledAt: string | null;
    }) {
      await call(`${BASE}${ofModule}`, { method: "POST", body: input });
    },
    async change(id: string, change: { action: "stop" | "start" } | { scheduledAt: string }) {
      await call(one(id), { method: "PATCH", body: change });
    },
    async remove(id: string) {
      await call(one(id), { method: "DELETE" });
    },
    recipients: (id: string, after: number) =>
      call(`${one(id)}/recipients?after=${after}`) as Promise<{
        data: RecipientRow[];
        next: number | null;
      }>,
  };
}
export type MassMailPort = ReturnType<typeof createMassMailPort>;
