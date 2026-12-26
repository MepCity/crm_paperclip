"use client";

import { useEffect } from "react";
import { useCurrentUserId, usePreference } from "@/lib/preferences";
import { RECORD_DETAIL_RAIL_VISIBLE_KEY, RECORD_RAIL_COOKIE } from "./record-detail-rail";

/**
 * Whether the related lists stand beside a record. The server learns of it by a cookie: a page
 * drawn with them would move under the pointer when the browser takes them away.
 */
export function useRailVisible(orgSlug: string) {
  const preference = usePreference(RECORD_DETAIL_RAIL_VISIBLE_KEY, true);
  const [visible] = preference;
  const userId = useCurrentUserId();
  useEffect(() => {
    if (!userId) return;
    const age = visible ? 0 : 60 * 60 * 24 * 365;
    // biome-ignore lint/suspicious/noDocumentCookie: the cookie store is missing in some browsers
    document.cookie = `${RECORD_RAIL_COOKIE}=${userId}; Path=/crm/${encodeURIComponent(orgSlug)}; Max-Age=${age}; SameSite=Lax`;
  }, [visible, userId, orgSlug]);
  return preference;
}
