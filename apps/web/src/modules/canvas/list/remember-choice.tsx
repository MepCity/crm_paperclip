"use client";

import { useCallback, useEffect } from "react";
import { useMadeModules } from "@/lib/made-modules-context";
import { readStoredPreference, useCurrentUserId } from "@/lib/preferences";
import { getModuleEntries } from "../../directory";
import { LIST_CANVAS_COOKIE, listCanvasPreference } from "./choice-cookie";

/** Keep the browser's presentation choice as a hint for page reads. */
export function useRememberCanvasChoice(orgSlug: string) {
  const userId = useCurrentUserId();
  const made = useMadeModules();
  return useCallback(
    (change?: { module: string; design: string }) => {
      if (!userId) return;
      const scope = { orgSlug, userId };
      const chosen = [...getModuleEntries(), ...made].flatMap(({ apiName }) => {
        const design =
          change?.module === apiName
            ? change.design
            : readStoredPreference(scope, listCanvasPreference(apiName), "");
        return design ? [apiName] : [];
      });
      const value = encodeURIComponent(JSON.stringify([userId, ...chosen]));
      // biome-ignore lint/suspicious/noDocumentCookie: The choice must reach the next navigation synchronously.
      document.cookie = `${LIST_CANVAS_COOKIE}=${value}; Path=/crm/${encodeURIComponent(orgSlug)}/tab; SameSite=Lax`;
    },
    [orgSlug, userId, made],
  );
}

/** Seed the hint from existing browser preferences before the person opens a list. */
export function RememberListCanvas({ orgSlug }: { orgSlug: string }) {
  const remember = useRememberCanvasChoice(orgSlug);
  useEffect(() => remember(), [remember]);
  return null;
}
