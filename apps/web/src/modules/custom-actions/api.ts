import type { OfferedLink } from "@crm/core/custom-actions";
import { apiFetch } from "@/lib/api/client/fetch";

const ofModule = (module: string) => `module=${encodeURIComponent(module)}`;

export const fetchLinks = async (orgSlug: string, module: string) =>
  (
    (await apiFetch(orgSlug, `/crm/v2.2/settings/custom_links?${ofModule(module)}`)) as {
      data: OfferedLink[];
    }
  ).data;

export const fetchLinkAddress = async (
  orgSlug: string,
  module: string,
  id: string,
  recordId: string,
) =>
  (
    (await apiFetch(
      orgSlug,
      `/crm/v2.2/settings/custom_links/${encodeURIComponent(id)}/open?${ofModule(module)}`,
      { method: "POST", read: true, body: { record_id: recordId } },
    )) as { address: string }
  ).address;
