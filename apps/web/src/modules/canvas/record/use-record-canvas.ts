"use client";

import type { CanvasView } from "@crm/core/canvas/model";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client/fetch";
import { usePageRefetchOnMount } from "@/lib/api/client/page-hydration";
import { apiKeys } from "@/lib/api/client/query-keys";
import { usePreference } from "@/lib/preferences";

export interface RecordCanvas {
  loading: boolean;
  /** The design of the person's profile; null without one, or when it could not be read. */
  design: CanvasView | null;
  /** The person looks at the standard page although there is a design. */
  standard: boolean;
  setStandard: (standard: boolean) => void;
}

export function useRecordCanvas(orgSlug: string, module: string): RecordCanvas {
  const query = useQuery({
    queryKey: apiKeys.recordCanvas(orgSlug, module),
    refetchOnMount: usePageRefetchOnMount(),
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, `/crm/v2.2/canvas/record/${module}`)) as {
          design: CanvasView | null;
        }
      ).design ?? null,
    retry: false,
  });
  const [standard, setStandard] = usePreference(`canvas.standard.${module}`, false);
  return { loading: query.isLoading, design: query.data ?? null, standard, setStandard };
}
