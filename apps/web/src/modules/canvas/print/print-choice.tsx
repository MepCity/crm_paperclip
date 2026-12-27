"use client";

import type { CanvasView } from "@crm/core/canvas/model";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";

export function usePrintChoice(orgSlug: string, module: string, withDesign = false) {
  const t = useUiTranslations();
  const [choice, setChoice] = useState<string>();
  const { data } = useQuery({
    queryKey: ["canvas", "print", orgSlug, module],
    queryFn: async () => {
      const result = (await apiFetch(
        orgSlug,
        `/crm/v2.2/canvas/print/${encodeURIComponent(module)}`,
      )) as {
        designs: CanvasView[];
      };
      return result.designs;
    },
    retry: false,
  });
  const design =
    choice === undefined && withDesign ? data?.[0] : data?.find(({ id }) => id === choice);
  return {
    design,
    designs: data,
    setChoice,
    chooser: data?.length ? (
      <label className="flex flex-col gap-1 text-sm">
        {t("canvas.tabs.print")}
        <select
          className="rounded border border-border bg-surface px-2 py-1"
          value={design?.id ?? ""}
          onChange={(event) => setChoice(event.target.value)}
        >
          <option value="">{t("canvas.print.standard")}</option>
          {data.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
    ) : null,
  };
}

export type PrintChoice = ReturnType<typeof usePrintChoice>;
