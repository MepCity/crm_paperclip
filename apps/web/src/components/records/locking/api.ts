import type { RecordLockInfo } from "@crm/core/records/locking";
import { apiFetch } from "@/lib/api/client/fetch";

const recordPath = (module: string, recordId: string) =>
  `/crm/v2.2/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}`;

export const fetchRecordLock = async (orgSlug: string, module: string, recordId: string) =>
  (await apiFetch(
    orgSlug,
    `${recordPath(module, recordId)}/locking_information`,
  )) as RecordLockInfo;

/** Locks with a reason, or ends the lock without one; answers how the record stands then. */
export const changeRecordLock = async (
  orgSlug: string,
  module: string,
  recordId: string,
  reason: string | null,
) =>
  (await apiFetch(
    orgSlug,
    `${recordPath(module, recordId)}/actions/${reason === null ? "unlock" : "lock"}`,
    { method: "POST", ...(reason === null ? {} : { body: { reason } }) },
  )) as RecordLockInfo;
