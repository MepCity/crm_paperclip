"use client";

import type { TerritoryChoice } from "@crm/core/records/territories";
import { useUiTranslations } from "@/i18n/client-provider";
import { useTerritoryChoices } from "./use-territories";

/** A territory and everything below it, from rows in the order of the hierarchy. */
export function territoryIds(rows: readonly TerritoryChoice[], id: string): string[] {
  const start = rows.findIndex((row) => row.id === id);
  const top = rows[start];
  if (!top) return [id];
  const rest = rows.slice(start + 1);
  const end = rest.findIndex(({ depth }) => depth <= top.depth);
  return [top, ...(end < 0 ? rest : rest.slice(0, end))].map((row) => row.id);
}

/** Narrows a list to one territory with everything below it. */
export function TerritoryMenu({
  module,
  chosen,
  onChange,
}: {
  module: string;
  /** The territories the list is narrowed to; the first one is the choice. */
  chosen: readonly string[] | null;
  onChange: (ids: string[] | null) => void;
}) {
  const t = useUiTranslations();
  const { data = [] } = useTerritoryChoices(module, true);
  if (data.length === 0) return null;
  return (
    <select
      aria-label={t("territories.section")}
      className="max-w-48 rounded-md border border-control-border bg-surface px-2 py-1 text-md text-text"
      value={chosen?.[0] ?? ""}
      onChange={(event) =>
        onChange(event.target.value ? territoryIds(data, event.target.value) : null)
      }
    >
      <option value="">{t("territories.all")}</option>
      {data.map(({ id, name, depth }) => (
        <option key={id} value={id}>
          {"\u00a0\u00a0".repeat(depth) + name}
        </option>
      ))}
    </select>
  );
}
