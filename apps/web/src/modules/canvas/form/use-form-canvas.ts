"use client";

import type { CanvasView } from "@crm/core/canvas/model";
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/api/client/fetch";
import { usePreference } from "@/lib/preferences";
import type { CanvasChoice } from "../view-choice";

const DESKTOP = "(min-width: 640px)";

function subscribe(listener: () => void) {
  const media = window.matchMedia?.(DESKTOP);
  media?.addEventListener("change", listener);
  return () => media?.removeEventListener("change", listener);
}

/** Without an organization the form has the standard arrangement and nothing is asked. */
export function useFormCanvas(orgSlug: string | undefined, module: string): CanvasChoice {
  const desktop = useSyncExternalStore<boolean | null>(
    subscribe,
    () => window.matchMedia?.(DESKTOP).matches ?? false,
    () => null,
  );
  const query = useQuery({
    queryKey: ["canvas", "form", orgSlug, module],
    enabled: desktop === true && orgSlug !== undefined,
    queryFn: async () => {
      const response = (await apiFetch(
        orgSlug ?? "",
        `/crm/v2.2/canvas/form/${encodeURIComponent(module)}`,
      )) as { design: CanvasView | null };
      return response.design;
    },
    retry: false,
  });
  const [standard, setStandard] = usePreference(`canvas.standard.form.${module}`, false);
  return {
    loading: orgSlug !== undefined && (desktop === null || (desktop && query.isLoading)),
    design: (desktop && query.data) || null,
    standard,
    setStandard,
  };
}
