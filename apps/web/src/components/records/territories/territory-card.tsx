"use client";

import { isAppError, ValidationError } from "@crm/core/errors";
import { formatDate } from "@crm/core/format";
import type { ModuleApiName, RecordData } from "@crm/core/records";
import {
  type RecordTerritories,
  type TerritoryChange,
  territoryFieldOf,
} from "@crm/core/records/territories";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { useFormat } from "@/lib/format-context";
import { useAssignTerritories } from "./use-territories";

/** What a refused change says; the server names the reason under `territories`. */
export const changeError = (error: unknown, fallback: string) =>
  error instanceof ValidationError
    ? (Object.values(error.fieldErrors).flat()[0] ?? error.message)
    : isAppError(error)
      ? error.message
      : fallback;

/** The territories of a record; nothing where the record has no such field. */
export function TerritoryCard({ module, record }: { module: ModuleApiName; record: RecordData }) {
  const t = useUiTranslations();
  const format = useFormat();
  const orgSlug = useOrgSlug();
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState<string | null>(null);
  const assign = useAssignTerritories(module);
  const field = territoryFieldOf(record.fields);
  const shown = Object.hasOwn(record.fields, field);
  const { data } = useQuery({
    // A new assignment is asked for again.
    queryKey: [
      ...apiKeys.record(orgSlug, module, record.id),
      ...["territories", JSON.stringify(record.fields[field] ?? null)],
    ],
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, `/crm/v2.1/${module}/${record.id}/Territories`)) as {
          Territories: RecordTerritories | null;
        }
      ).Territories,
    enabled: shown,
  });
  if (!shown || !data) return null;

  async function change(next: TerritoryChange) {
    setError(null);
    try {
      await assign.mutateAsync({ ids: [record.id], ...next });
      setChosen("");
    } catch (refused) {
      setError(changeError(refused, t("common.error")));
    }
  }
  return (
    <section aria-label={t("territories.section")} className="detail-card space-y-2 p-5">
      <h3 className="detail-section-title">{t("territories.section")}</h3>
      {data.assigned.length === 0 && (
        <p className="text-md text-text-muted">{t("territories.inNone")}</p>
      )}
      <ul className="space-y-1">
        {data.assigned.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 text-md">
            <span className="text-text">{item.name}</span>
            <span className="text-sm text-text-muted">
              {item.assigned === "automatically"
                ? t("territories.byRule")
                : item.assignedAt
                  ? t("territories.byHandOn", { date: formatDate(item.assignedAt, format) })
                  : t("territories.byHand")}
            </span>
            {item.removable && (
              <Button
                variant="ghost"
                size="sm"
                isDisabled={assign.isPending}
                aria-label={t("territories.takeOut", { name: item.name })}
                onPress={() => void change({ remove: [item.id] })}
              >
                {t("territories.remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {data.choices.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("territories.choose")}
            className="rounded-md border border-control-border bg-surface px-3 py-2 text-md text-text"
            value={chosen}
            disabled={assign.isPending}
            onChange={(event) => setChosen(event.target.value)}
          >
            <option value="">{t("territories.choose")}</option>
            {data.choices.map(({ id, name, depth }) => (
              <option key={id} value={id}>
                {"\u00a0\u00a0".repeat(depth) + name}
              </option>
            ))}
          </select>
          <Button
            variant="secondary"
            size="sm"
            isDisabled={!chosen || assign.isPending}
            onPress={() => void change({ add: [chosen] })}
          >
            {t("territories.assign")}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
