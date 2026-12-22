import { useEffect } from "react";
import { RECENT_ITEMS_PATH } from "@/components/shell/recent-items";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";

/** Puts an opened record on top of the user's "Recent Items" once it has loaded. */
export function useRememberRecord(module: string, recordId: string, loaded: boolean): void {
  const orgSlug = useOrgSlug();
  useEffect(() => {
    if (!loaded) return;
    apiFetch(orgSlug, RECENT_ITEMS_PATH, {
      method: "POST",
      body: { module, id: recordId },
    }).catch(() => {
      // The list is a convenience; the record page does not depend on it.
    });
  }, [orgSlug, module, recordId, loaded]);
}
