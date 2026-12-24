import type { RecordShareInput } from "@crm/core/records/record-shares";
import { isShareableModule } from "@crm/core/records/record-shares";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client/fetch";
import type { SharingAnswer } from "@/lib/record-sharing";

const sharingPath = (module: string, recordId: string) =>
  `/crm/v2.2/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/sharing`;

const sharingKey = (orgSlug: string, module: string, recordId: string) => [
  "record-sharing",
  orgSlug,
  module,
  recordId,
];

/** How the record is shared; nothing for a module whose records are not shared one by one. */
export function useRecordSharing(
  orgSlug: string | null | undefined,
  module: string,
  recordId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: sharingKey(orgSlug ?? "", module, recordId),
    queryFn: async () =>
      (await apiFetch(orgSlug ?? "", sharingPath(module, recordId))) as SharingAnswer,
    enabled: Boolean(orgSlug && enabled) && isShareableModule(module),
    retry: false,
  });
}

export const saveSharing = async (
  orgSlug: string,
  module: string,
  recordId: string,
  share: RecordShareInput,
  notify: boolean,
) =>
  (await apiFetch(orgSlug, sharingPath(module, recordId), {
    method: "PUT",
    body: { share, notify },
  })) as SharingAnswer;

export const revokeSharing = async (orgSlug: string, module: string, recordId: string) =>
  (await apiFetch(orgSlug, sharingPath(module, recordId), { method: "DELETE" })) as SharingAnswer;
