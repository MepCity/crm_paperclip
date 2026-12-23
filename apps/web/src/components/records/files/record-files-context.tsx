"use client";

import type { RecordFile } from "@crm/core/records";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";
import { decodeError } from "@/lib/api/wire/errors";

export interface RecordFilesPlace {
  module: string;
  /** The record that holds the files shown; absent while a new one is written. */
  recordId?: string;
  /** The subform whose rows are written, so an upload can name its column. */
  subform?: string;
}

const PlaceContext = createContext<RecordFilesPlace | null>(null);

/** Tells image and file fields below it which record they belong to. */
export function RecordFilesProvider({
  module,
  recordId,
  children,
}: RecordFilesPlace & { children: ReactNode }) {
  const place = useMemo(() => ({ module, recordId }), [module, recordId]);
  return <PlaceContext.Provider value={place}>{children}</PlaceContext.Provider>;
}

export function SubformFilesProvider({ name, children }: { name: string; children: ReactNode }) {
  const outer = useContext(PlaceContext);
  const place = useMemo(() => (outer ? { ...outer, subform: name } : null), [outer, name]);
  return <PlaceContext.Provider value={place}>{children}</PlaceContext.Provider>;
}

export const useRecordFilesPlace = () => useContext(PlaceContext);

const contentKey = (id: string) => ["record-file", id] as const;

/** Keeps what was just uploaded, as no saved record gives it out yet. */
export const rememberContent = (client: QueryClient, id: string, content: Blob) =>
  client.setQueryData(contentKey(id), content);

/** The bytes of a file, read once; `enabled` false waits until they are wanted. */
export function useFileContent(file: RecordFile, enabled = true) {
  const org = useOptionalOrgSlug();
  const place = useRecordFilesPlace();
  return useQuery({
    queryKey: contentKey(file.id),
    enabled: enabled && Boolean(org && place?.recordId),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async (): Promise<Blob> => {
      const response = await fetch(
        `/crm/v2.2/${encodeURIComponent(place?.module ?? "")}/${encodeURIComponent(
          place?.recordId ?? "",
        )}/files/${encodeURIComponent(file.id)}`,
        { credentials: "same-origin", headers: { [CRM_ORG_HEADER]: org ?? "" } },
      );
      if (!response.ok) throw decodeError(response.status, await response.json().catch(() => null));
      return response.blob();
    },
  });
}
